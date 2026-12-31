"""Install or update Rocketfly III on a local Docker host."""
import argparse
from getpass import getpass
import json
import os
from pathlib import Path
import re
import socket
import tempfile
import subprocess
import sys
import time
import webbrowser
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import urlopen

HOME_DIR = Path(__file__).resolve().parent
CONFIG = HOME_DIR / "connection.json"


def port_number(value):
    port = int(value)
    if not 1 <= port <= 65535:
        raise ValueError("Choose a port between 1 and 65535.")
    return str(port)


def save_settings(settings):
    with tempfile.NamedTemporaryFile(mode="w", dir=CONFIG.parent, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            json.dump(settings, stream)
            stream.close()
            os.replace(temporary, CONFIG)
        finally:
            temporary.unlink(missing_ok=True)


def check_port(port):
    with socket.socket() as probe:
        try:
            probe.bind(("127.0.0.1", int(port)))
        except OSError as error:
            raise RuntimeError(f"Local port {port} is unavailable. Choose another port.") from error


def check_docker():
    for args, remedy in [
        (["compose", "version"], "Install Docker Compose v2 or Docker Desktop."),
        (["info"], "Start Docker and check access to the local Linux Docker engine."),
    ]:
        try:
            subprocess.run(["docker", *args], check=True, stdout=subprocess.DEVNULL, timeout=30)
        except FileNotFoundError as error:
            raise RuntimeError("Install Docker and reopen your terminal.") from error
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
            raise RuntimeError(remedy) from error


def install_options(args):
    project = args.project_name
    if project is None:
        project = os.getenv("COMPOSE_PROJECT_NAME") or (
            input("Docker Compose project name [rocketflyiii]: ").strip() or "rocketflyiii"
        )
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]*", project):
        raise ValueError("Use lowercase letters, digits, hyphens or underscores. Start with a letter or digit.")
    tag = args.rf_version
    if tag is None:
        tag = os.getenv("ROCKETFLY_TAG") or (
            input("Rocketfly III version (vX.Y.Z or stable) [stable]: ").strip() or "stable"
        )
    if not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}", tag):
        raise ValueError("Enter a Docker image tag such as stable or v0.2.2.")
    return {"COMPOSE_PROJECT_NAME": project, "ROCKETFLY_TAG": tag}


def configure(options):
    print("Enter the Firefly III URL reachable from inside Docker.")
    print("For Firefly on this computer, use host.docker.internal and its published port.")
    url = input("Firefly III base URL: ").strip().rstrip("/")
    address = urlsplit(url)
    if address.scheme not in {"http", "https"} or not address.hostname or address.username or address.password:
        raise ValueError("Enter an HTTP or HTTPS base URL without credentials.")
    if address.hostname in {"127.0.0.1", "::1", "localhost"}:
        raise ValueError("Use a Firefly address reachable from the container.")
    token = getpass("Firefly III personal access token (hidden): ").strip()
    if not token:
        raise ValueError("A Firefly III token is required.")
    port = port_number(input("Local Rocketfly III port [8080]: ").strip() or "8080")
    check_port(port)
    settings = {**options, "FIREFLY_BASE_URL": url, "FIREFLY_API_TOKEN": token, "ROCKETFLY_PORT": str(port)}
    with os.fdopen(os.open(CONFIG, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as stream:
        json.dump(settings, stream)
    return settings


def wait_for_startup(base, project="rocketflyiii"):
    deadline = time.monotonic() + 60
    while True:
        try:
            with urlopen(base + "/setup.html", timeout=2):
                return
        except (ConnectionResetError, URLError, TimeoutError) as error:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise RuntimeError(
                    f"Rocketfly III did not become ready at {base}. Last error: {error}. "
                    f"Check docker logs {project}-rocketflyiii-1."
                ) from error
            time.sleep(min(1, remaining))


def docker_output(command, env):
    # Compose config and inspect contain credentials. Never echo their output.
    try:
        return subprocess.run(command, env=env, capture_output=True, check=True,
                              timeout=30, encoding="utf-8").stdout
    except (subprocess.SubprocessError, OSError, UnicodeError) as error:
        raise RuntimeError("Cannot inspect the installation. Check Docker context and Compose configuration.") from error


def check_upgrade(compose, env):
    try:
        plan = json.loads(docker_output(compose + ["config", "--format", "json"], env))
        service = plan["services"]["rocketflyiii"]
        ids = docker_output(compose + ["ps", "--all", "--quiet", "rocketflyiii"], env).split()
        if len(ids) != 1:
            raise RuntimeError("Expected one existing Rocketfly III container. Check Docker context and project name.")
        container = json.loads(docker_output(["docker", "container", "inspect", ids[0]], env))[0]
        config = container["Config"]
        if config["Labels"]["com.docker.compose.project"] != plan["name"]:
            raise RuntimeError("Compose project differs from the installed project.")
        mounted = [m for m in container["Mounts"] if m["Destination"] == "/data"]
        planned = [m for m in service["volumes"] if m["target"] == "/data"]
        if (len(mounted) != 1 or len(planned) != 1 or mounted[0]["Type"] != "volume"
                or planned[0]["type"] != "volume" or planned[0].get("read_only") or not mounted[0]["RW"]):
            raise RuntimeError("Expected a writable named volume at /data. Review the storage configuration.")
        volume = mounted[0]["Name"]
        target = plan["volumes"][planned[0]["source"]]["name"]
        if target != volume:
            raise RuntimeError(f"Storage mismatch. /data uses {volume}, but Compose selects {target}. "
                               "Restore the original volume name before upgrading.")
        port = port_number(env["ROCKETFLY_PORT"])
        ports = service.get("ports", [])
        bindings = container["HostConfig"]["PortBindings"]
        if (len(ports) != 1 or str(ports[0]["target"]) != "8080" or ports[0].get("protocol", "tcp") != "tcp"
                or str(ports[0].get("published")) != port or ports[0].get("host_ip") != "127.0.0.1"
                or bindings != {"8080/tcp": [{"HostIp": "127.0.0.1", "HostPort": port}]}):
            raise RuntimeError("Port mismatch. Preserve the existing loopback port in connection.json and Compose.")
        installed = dict(item.split("=", 1) for item in config["Env"] if "=" in item)
        for key in ("FIREFLY_BASE_URL", "FIREFLY_API_TOKEN"):
            value = env[key]
            current = installed.get(key, "")
            if key == "FIREFLY_BASE_URL":
                current = current.rstrip("/")
            if not value or current != value or service["environment"].get(key) != value:
                raise RuntimeError("Firefly connection differs from the installation. Verify the saved settings.")
        print(f"Upgrade check passed. Project {plan['name']}, volume {volume}, port 127.0.0.1:{port}.")
        print(f"Installed image {config['Image']} ({container['Image']}).")
    except (KeyError, TypeError, ValueError, IndexError) as error:
        raise RuntimeError("Cannot verify the installed Docker configuration. Check the release instructions.") from error


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--setup", action="store_true", help="Issue a new first-time setup token")
    parser.add_argument("--port", type=port_number, metavar="PORT",
                        help="Change the local port of an existing installation")
    parser.add_argument("--check-upgrade", action="store_true",
                        help="Compare saved settings and Compose with the existing container without changing it")
    parser.add_argument("--upgrade", metavar="TAG",
                        help="Upgrade an existing installation to vX.Y.Z or stable. Back up first.")
    parser.add_argument("--no-browser", action="store_true", help="Print the setup link without opening it")
    parser.add_argument("--project-name", "-project-name", help="First install only. Docker Compose project name")
    parser.add_argument("--rf-version", "-rf-version", help="First install only. Rocketfly III image tag")
    args = parser.parse_args()
    if CONFIG.exists() and (args.project_name is not None or args.rf_version is not None):
        parser.error("Project and version options are for new installations only. Use --upgrade to change versions.")
    if args.check_upgrade and (not CONFIG.is_file() or args.port or args.setup or args.upgrade is not None):
        parser.error("Use --check-upgrade alone inside an existing installation.")
    if args.upgrade is not None:
        if not re.fullmatch(r"stable|v[0-9]+\.[0-9]+\.[0-9]+", args.upgrade):
            parser.error("Choose a published release tag vX.Y.Z or stable.")
        if not CONFIG.exists() or args.port or args.setup:
            parser.error("Use --upgrade alone in an existing installation.")
    if args.port and not CONFIG.exists():
        parser.error("Run the launcher once to configure the Firefly connection first.")
    check_docker()
    first = not CONFIG.exists()
    settings = configure(install_options(args)) if first else json.loads(CONFIG.read_text())
    original_url = settings["FIREFLY_BASE_URL"]
    settings["FIREFLY_BASE_URL"] = original_url.rstrip("/")
    changed = args.port is not None and args.port != str(settings["ROCKETFLY_PORT"])
    if changed:
        check_port(args.port)
        settings["ROCKETFLY_PORT"] = args.port
    env = os.environ.copy()
    for key in ("FIREFLY_BASE_URL", "FIREFLY_API_TOKEN", "ROCKETFLY_PORT"):
        env[key] = settings[key]
    if settings.get("COMPOSE_PROJECT_NAME"):
        env["COMPOSE_PROJECT_NAME"] = settings["COMPOSE_PROJECT_NAME"]
    if args.upgrade or settings.get("ROCKETFLY_TAG"):
        env["ROCKETFLY_TAG"] = args.upgrade or settings["ROCKETFLY_TAG"]
    compose = ["docker", "compose", "-f", str(HOME_DIR / "compose.yaml")]
    if args.check_upgrade or args.upgrade:
        check_upgrade(compose, env)
        if args.check_upgrade:
            return
    if not args.port:
        subprocess.run(compose + ["pull"], env=env, check=True)
    if args.upgrade:
        # Retain the target after a failed startup to avoid an implicit downgrade.
        settings["ROCKETFLY_TAG"] = args.upgrade
        save_settings(settings)
    subprocess.run(compose + ["up", "-d"], env=env, check=True)
    if changed or settings["FIREFLY_BASE_URL"] != original_url:
        save_settings(settings)
    base = "http://127.0.0.1:" + env["ROCKETFLY_PORT"]
    wait_for_startup(base, env.get("COMPOSE_PROJECT_NAME") or "rocketflyiii")
    if args.upgrade:
        subprocess.run(compose + ["images"], env=env, check=True)
    if first or args.setup:
        subprocess.run(compose + ["exec", "-T", "rocketflyiii", "java", "/app/SetupToken.java"],
                       env=env, check=True)
        print("Create your first System Admin at " + base + "/setup.html")
    print("Sign in at " + base + "/login")
    if first and not args.no_browser and not os.getenv("SSH_CONNECTION"):
        try:
            webbrowser.open(base + "/setup.html")
        except (webbrowser.Error, OSError):
            print("Open the setup link above in your browser.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, KeyError, ValueError, RuntimeError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
