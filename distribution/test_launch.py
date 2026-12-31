import json
import tempfile
from pathlib import Path
import unittest
from unittest.mock import MagicMock, patch

import launch


class StartupTests(unittest.TestCase):
    @patch("launch.time.sleep")
    def test_reset_then_ready(self, sleep):
        with patch("launch.urlopen", side_effect=[ConnectionResetError(104, "reset"), MagicMock()]) as probe:
            launch.wait_for_startup("http://127.0.0.1:18080")
        self.assertEqual(probe.call_count, 2)
        sleep.assert_called_once()

    def test_persistent_reset_reports_diagnostics(self):
        with patch("launch.time.monotonic", side_effect=[0, 61]), patch(
            "launch.urlopen", side_effect=ConnectionResetError(104, "reset")
        ):
            with self.assertRaisesRegex(RuntimeError, "Last error: .*reset.*docker logs"):
                launch.wait_for_startup("http://127.0.0.1:18080")

class ConnectionTests(unittest.TestCase):
    def test_install_and_upgrade_normalize_base_url(self):
        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / "connection.json"
            with patch.object(launch, "CONFIG", config), patch("launch.getpass", return_value="fixture"), patch(
                "builtins.input", side_effect=["https://example.org/firefly///", ""]
            ):
                with patch("launch.check_port"):
                    launch.configure({})
                settings = json.loads(config.read_text())
                self.assertEqual(settings["FIREFLY_BASE_URL"], "https://example.org/firefly")
                settings["FIREFLY_BASE_URL"] += "/"
                config.write_text(json.dumps(settings))
                with patch("sys.argv", ["launch.py"]), patch("launch.subprocess.run") as run, patch("launch.wait_for_startup"):
                    launch.main()
                self.assertEqual(json.loads(config.read_text())["FIREFLY_BASE_URL"], "https://example.org/firefly")
                self.assertEqual(run.call_args.kwargs["env"]["FIREFLY_BASE_URL"], "https://example.org/firefly")


class UpgradeTests(unittest.TestCase):
    def test_check_only_and_failed_upgrade_never_write_or_pull(self):
        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / "connection.json"
            saved = json.dumps({"FIREFLY_BASE_URL": "https://fixture.invalid/",
                                "FIREFLY_API_TOKEN": "fixture", "ROCKETFLY_PORT": "18080"})
            config.write_text(saved)
            with patch.object(launch, "CONFIG", config), patch("launch.check_docker"), \
                    patch("launch.check_upgrade") as check, patch("launch.subprocess.run") as run:
                with patch("sys.argv", ["launch.py", "--check-upgrade"]):
                    launch.main()
                check.assert_called_once()
                check.side_effect = RuntimeError("Storage mismatch")
                with patch("sys.argv", ["launch.py", "--upgrade", "stable"]), \
                        self.assertRaisesRegex(RuntimeError, "Storage mismatch"):
                    launch.main()
                run.assert_not_called()
                self.assertEqual(config.read_text(), saved)

    @patch("launch.check_upgrade")
    def test_existing_installation(self, preflight):
        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / "connection.json"
            settings = {"FIREFLY_BASE_URL": "https://example.org", "FIREFLY_API_TOKEN": "fixture",
                        "ROCKETFLY_PORT": "18080", "extra": True}
            config.write_text(json.dumps(settings))
            with patch.object(launch, "CONFIG", config), patch("launch.subprocess.run") as run, \
                    patch("launch.wait_for_startup") as ready:
                def invoke(*args):
                    with patch("sys.argv", ["launch.py", *args]):
                        launch.main()

                with self.assertRaises(SystemExit):
                    invoke("--upgrade", "invalid")
                run.assert_not_called()
                run.side_effect = [None, None, OSError("pull failed")]
                with self.assertRaises(OSError):
                    invoke("--upgrade", "v0.2.0")
                self.assertEqual(json.loads(config.read_text()), settings)
                preflight.assert_called_once()
                run.side_effect = None
                ready.side_effect = RuntimeError("startup failed")
                with self.assertRaises(RuntimeError):
                    invoke("--upgrade", "v0.2.0")
                settings["ROCKETFLY_TAG"] = "v0.2.0"
                self.assertEqual(json.loads(config.read_text()), settings)
                ready.side_effect = None
                invoke()
                self.assertEqual(run.call_args.kwargs["env"]["ROCKETFLY_TAG"], "v0.2.0")
                invoke("--upgrade", "stable")
                self.assertEqual(run.call_args.args[0][-1], "images")
                ready.assert_called_with("http://127.0.0.1:18080", launch.os.getenv("COMPOSE_PROJECT_NAME") or "rocketflyiii")
                self.assertFalse(any("exec" in c.args[0] for c in run.call_args_list))


class InstallerTests(unittest.TestCase):
    def test_missing_docker(self):
        with patch("launch.subprocess.run", side_effect=FileNotFoundError), self.assertRaisesRegex(
            RuntimeError, "Install Docker"
        ):
            launch.check_docker()

    def test_port_conflict(self):
        with launch.socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            listener.listen()
            with self.assertRaisesRegex(RuntimeError, "Choose another port"):
                launch.check_port(listener.getsockname()[1])

    def test_browser_on_first_install_only(self):
        for flags in ([], ["--no-browser"]):
            with tempfile.TemporaryDirectory() as folder, patch.object(
                launch, "CONFIG", Path(folder) / "connection.json"
            ), patch("launch.check_port"), patch("launch.getpass", return_value="fixture"), patch(
                "builtins.input", side_effect=["", "", "https://example.org", "18080"]
            ), patch("launch.wait_for_startup"), patch("launch.subprocess.run"), patch(
                "launch.webbrowser.open"
            ) as browser, patch.dict("os.environ", {"SSH_CONNECTION": ""}, clear=True), patch(
                "sys.argv", ["launch.py", *flags]
            ):
                launch.main()
                launch.main()
                if flags:
                    browser.assert_not_called()
                else:
                    browser.assert_called_once_with("http://127.0.0.1:18080/setup.html")


class InstallOptionsTests(unittest.TestCase):
    def test_first_run_and_restart(self):
        cases = [
            ([], {}, ["", ""], "rocketflyiii", "stable"),
            ([], {}, ["uat", "v0.2.2"], "uat", "v0.2.2"),
            ([], {"COMPOSE_PROJECT_NAME": "custom"}, ["stable"], "custom", "stable"),
            ([], {"ROCKETFLY_TAG": "local-dev"}, ["test"], "test", "local-dev"),
            (["-project-name", "uat", "-rf-version", "v0.2.2"],
             {"COMPOSE_PROJECT_NAME": "other", "ROCKETFLY_TAG": "stable"}, [], "uat", "v0.2.2"),
        ]
        for flags, env, answers, project, tag in cases:
            with self.subTest(flags=flags, env=env), tempfile.TemporaryDirectory() as folder, patch.object(
                launch, "CONFIG", Path(folder) / "connection.json"
            ), patch.dict("os.environ", env, clear=True), patch("launch.check_port"), patch(
                "launch.getpass", return_value="fixture"
            ), patch("builtins.input", side_effect=answers + ["https://example.org", "18081"]), patch(
                "launch.wait_for_startup"
            ), patch("launch.subprocess.run") as run:
                with patch("sys.argv", ["launch.py", "--no-browser", *flags]):
                    launch.main()
                with patch.dict("os.environ", {"COMPOSE_PROJECT_NAME": "other", "ROCKETFLY_TAG": "other"}), patch(
                    "sys.argv", ["launch.py"]
                ):
                    launch.main()
                for call in run.call_args_list:
                    if "env" in call.kwargs:
                        self.assertEqual(call.kwargs["env"]["COMPOSE_PROJECT_NAME"], project)
                        self.assertEqual(call.kwargs["env"]["ROCKETFLY_TAG"], tag)

    def test_invalid_options_before_credentials(self):
        for project, tag in [("Bad Name", "stable"), ("uat", "repo/tag")]:
            with self.assertRaises(ValueError):
                launch.install_options(launch.argparse.Namespace(project_name=project, rf_version=tag))
