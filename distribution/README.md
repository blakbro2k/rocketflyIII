# Run Rocketfly III on your PC

Use a local Docker engine with Linux containers and Compose v2, plus Python 3.10 or newer. No source build is needed. For a remote server follow the [VPS guide](https://github.com/blakbro2k/rocketflyIII/blob/main/docs/vps.md).

## Download and run

Use a fresh private folder for your first installation. Existing users should follow the upgrade instructions below.

### Windows 11 with PowerShell

Install [Python 3](https://www.python.org/downloads/windows/) with the Python launcher and [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/) with WSL 2. Start Docker Desktop from Start, select Linux containers and wait for the engine. Open PowerShell.

```powershell
$ErrorActionPreference = "Stop"
Set-Location $HOME
New-Item -ItemType Directory rocketflyiii
Set-Location rocketflyiii
Invoke-WebRequest "https://github.com/blakbro2k/rocketflyIII/releases/latest/download/rocketflyiii-local.zip" -OutFile local.zip
Expand-Archive local.zip -DestinationPath .
py -3 launch.py
```

### Windows with Git Bash

Start Docker Desktop and extract the ZIP. In Git Bash, open the extracted folder and use
`winpty` for interactive input, including the hidden Firefly token.

```bash
winpty py -3 launch.py
```

If `winpty` is unavailable, open PowerShell in that folder and run `py -3 launch.py`.

### macOS or Ubuntu 24.04

On macOS install [Python](https://www.python.org/downloads/macos/) and [Docker Desktop](https://docs.docker.com/desktop/setup/install/mac-install/). Open Docker from Applications and wait for the engine.

On Ubuntu install [Docker Engine and its Compose plugin](https://docs.docker.com/engine/install/ubuntu/), run `sudo systemctl enable --now docker` and `sudo apt install python3 curl unzip`. Use an account with Docker access. Docker group membership grants root-level privileges.

```sh
mkdir -m 700 ~/rocketflyiii &&
cd ~/rocketflyiii &&
curl -fL https://github.com/blakbro2k/rocketflyIII/releases/latest/download/rocketflyiii-local.zip -o local.zip &&
unzip local.zip &&
python3 launch.py
```

## Choose a project and version on first launch

Press Enter at both prompts for project `rocketflyiii` and version `stable`. For a second
installation use a separate folder, a unique project name and a free port. Reusing a
project name can reuse its container and data. A project named `rocketflyiii-uat` uses
container `rocketflyiii-uat-rocketflyiii-1`. Substitute your container name in the commands below.

You can skip either prompt with `--project-name` or `--rf-version`, for example
`winpty py -3 launch.py --project-name rocketflyiii-uat --rf-version v0.2.2`.
Flags take priority over `COMPOSE_PROJECT_NAME` and `ROCKETFLY_TAG`. The launcher
prompts only for missing choices and saves both in connection.json. On later runs saved
values take priority over the shell. For older installations without saved choices,
continue setting the original environment variables. Use `--upgrade` for version changes.

## Complete setup

1. Enter your Firefly III base URL and a personal access token from your Firefly profile. Rocketfly III only reads Firefly data. For Firefly on this PC use `http://host.docker.internal:8080` with Firefly’s actual published port. On Linux the service must accept connections from the Docker bridge. Keep it firewalled or use its reachable HTTPS hostname.
2. Choose a free port for Rocketfly III. Use 18080 if Firefly occupies 8080. After startup the launcher prints the setup link and tries to open it. If needed, open the printed address yourself, such as `http://127.0.0.1:18080/setup.html`.
3. Enter the one-time token printed in the terminal within 15 minutes and create your System Admin login. Sign in at the printed login URL.

## Daily operation

Use `docker stop rocketflyiii-rocketflyiii-1` and `docker start rocketflyiii-rocketflyiii-1` to stop and restart without pulling an image. Check `docker logs --tail 100 rocketflyiii-rocketflyiii-1` locally for startup errors. If Docker is unavailable, start the engine and check `docker info` and `docker compose version`.

Run the same launcher from the same folder to pull the selected image (stable by default) and restart. The Compose volume persists profiles and grants. Keep the folder private: `connection.json` contains your Firefly token in plaintext. Edit this file with the app stopped to update connection settings. To retry interrupted first-time setup or replace an expired first-time token, run the launcher with `--setup`.

To move an existing installation to port 18080, run `python3 launch.py --port 18080` (Windows: `py -3 launch.py --port 18080`). This reapplies the Compose port mapping and prints the new login URL. If your first launch failed because its port was occupied, use `--port 18080 --setup` to finish admin setup. Update any SSH tunnel or reverse proxy to use the new port.

## Upgrade an existing Docker installation

Use the same Docker context, Compose project and installation folder. The default container is `rocketflyiii-rocketflyiii-1`. The named volume mounted at `/data` holds the local database. Never run `docker compose down -v` during an upgrade.

1. Record the running release and image ID with `docker inspect --format "{{.Config.Image}} {{.Image}}" rocketflyiii-rocketflyiii-1`. If using stable, identify the matching versioned release before proceeding. Keep the old image.
2. Stop the app with `docker stop rocketflyiii-rocketflyiii-1`. Copy the entire installation folder, including connection.json, into a new private backup directory. From that directory run `docker cp rocketflyiii-rocketflyiii-1:/data ./data`. Verify the files are present and protect the backup like a password. Test restoration on an isolated Docker host. Start the original container with `docker start rocketflyiii-rocketflyiii-1`.
3. From the target release's local ZIP, copy launch.py and compose.yaml into the original folder. Preserve connection.json and any custom Compose settings, especially the volume and project name.
4. Run `python3 launch.py --check-upgrade` (Windows `py -3 launch.py --check-upgrade`). This reads the saved connection, resolved Compose configuration and existing container, including a stopped one. It does not pull an image, start a service or write settings. Check the reported image ID, volume and loopback port against your backup. If they differ, stop here. Do not run the plain launcher to bypass a failed check.
5. Run `python3 launch.py --upgrade TAG` (Windows `py -3 launch.py --upgrade TAG`), replacing TAG with the published version from the same release as the ZIP. The upgrade repeats the check before pulling. The launcher pulls the image, saves the tag, replaces the app and waits for the local setup page to respond. A saved tag overrides ROCKETFLY_TAG in the shell. Use `--upgrade stable` to follow stable again.
6. Check the printed image tag and ID against the intended release. Sign in at the printed URL with an existing profile. Verify preferences, Firefly connectivity and account and budget grants with a restricted role. Stop if first-time setup appears.

### Existing VPS with a custom volume

Before replacing any files, record the volume name and port locally. Run these commands on the Docker host with the same Docker permissions and context used for installation.

```sh
docker inspect --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' rocketflyiii-rocketflyiii-1
docker port rocketflyiii-rocketflyiii-1 8080/tcp
```

If the original Compose file specifies a custom volume name, retain that exact name under the top-level volumes section. For example, replace `my_existing_profiles` with the recorded name.

```yaml
volumes:
  profiles:
    name: my_existing_profiles
```

Keep your existing loopback port in connection.json and leave the reverse proxy pointing to it. If the saved settings belong to root, use the same administrator context as before. Never paste connection.json, raw Docker inspection output or resolved Compose configuration into a support request. The check does not verify backup contents, reverse proxy routing, database migrations or Firefly availability. Rehearse restoration before upgrading.

### Local passwords

Open **Settings → Change password** and enter the current and new passwords. Passwords require at least 12 characters and at most 72 UTF-8 bytes. Changing a password invalidates existing sessions. Rocketfly III stores BCrypt hashes in the local profiles database. Firefly III credentials are independent.

In **Settings → Profiles**, expand **Manage password and recovery** for another active user. Re-enter your own administrator password to set a replacement directly, generate a temporary password or register a recovery email. A temporary password expires in 30 minutes and requires a password change before accessing data. Share it privately. Verify the address with the user before registering it. Clearing the address removes email recovery.

### Optional email recovery

Set the following in a private Compose environment file beside the distribution compose.yaml and rerun the launcher. Use the public HTTPS origin of the installation and a mail server supporting STARTTLS. Keep credentials out of source control.

```dotenv
RF_PUBLIC_URL=https://rocketfly.example.org
RF_MAIL_HOST=smtp.example.org
RF_MAIL_PORT=587
RF_MAIL_USER=mailer@example.org
RF_MAIL_PASSWORD=replace-with-mail-credential
RF_MAIL_FROM=mailer@example.org
```

Rocketfly III checks the SMTP connection at startup and every five minutes, including TLS and authentication when configured. Until a check succeeds, sign-in directs users to their administrator. A failed send also disables requests until the next successful check. A connection check cannot verify inbox delivery. Previously issued links still work until they expire or are used.

Use **Forgot password?** with your local username. The latest emailed link is single-use and expires after 15 minutes. Without mail, ask a System Admin for a temporary password. The server limits recovery requests. Check the container logs for delivery failures.

### Recover a protected administrator

The first administrator must recover access from the Docker host. Older databases lack creation order, so existing administrators are protected on upgrade. The setup page works only before the first profile exists.

For the default installation, back up the profiles volume and use the following commands on the host. Replace OWNER with the administrator username and IMAGE_ID with the image ID printed by the first command. The offline command uses the stopped container's volume and prompts for the new password twice with input hidden.

```sh
docker inspect --format "{{.Image}}" rocketflyiii-rocketflyiii-1
docker stop rocketflyiii-rocketflyiii-1
docker run --rm -it --network none --volumes-from rocketflyiii-rocketflyiii-1 IMAGE_ID reset-admin OWNER
docker start rocketflyiii-rocketflyiii-1
```

### Recovery

A failed pull leaves the saved tag unchanged. If startup or a database migration fails, check `docker logs --tail 100 rocketflyiii-rocketflyiii-1` locally. The selected tag remains saved. Retry with the same version after fixing the cause. If the new image may have changed the database, restore the pre-upgrade snapshot before running the old image.

Stop the app. Restore the saved installation folder and use the recorded versioned image in compose.yaml. For the default installation, give the top-level profiles volume a fresh unused name with `profiles: {name: rocketflyiii_restored}`. Create that volume with `docker volume create rocketflyiii_restored`. From the backup folder run the following, substituting the recorded image ID for OLD_IMAGE_ID.

```sh
docker create --name rf-restore -v rocketflyiii_restored:/data OLD_IMAGE_ID
docker cp ./data/. rf-restore:/data/
docker rm rf-restore
```

Check that restored files are writable by the application user. Run the restored launcher from the original installation folder and repeat the sign-in and permissions checks. Keep the failed volume untouched for investigation. Changes made after the snapshot are absent from the restored database. Firefly III data is unaffected.
