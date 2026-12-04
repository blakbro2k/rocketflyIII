# Run RocketFlyIII locally

Install Docker Desktop in Linux container mode or Docker Engine with Compose v2, and Python 3. Start Docker. Have your Firefly III base URL and personal access token ready.

1. Download `rocketflyiii-local.zip` from the [latest release](https://github.com/blakbro2k/rocketflyIII/releases/latest). Extract it into a permanent folder under your own user account.
2. Open a terminal in the extracted folder. On Windows run `py -3 launch.py`. On macOS or Linux run `python3 launch.py`.
3. Enter the Firefly address reachable from Docker, your token, and a free local port (default 8080). For Firefly on the same machine use e.g. `http://host.docker.internal:8081` if Firefly publishes port 8081 on an interface reachable from Docker. For remote Firefly use its HTTPS URL.
4. The launcher pulls the image, starts RocketFlyIII, and prints a one-time token. Open the printed setup URL (default `http://127.0.0.1:8080/setup.html`) within 15 minutes. Enter the token and choose your System Admin username and password. Then open `http://127.0.0.1:8080/login` and sign in. Use your chosen port if you changed it.

Run the same launcher from the same folder to pull the selected image (stable by default) and restart. The Compose volume persists profiles and grants. Keep the folder private: `connection.json` contains your Firefly token in plaintext. Edit this file with the app stopped to update connection settings. To retry interrupted first-time setup, replace an expired token, or recover an admin, run the launcher with `--setup`.

To move an existing installation to port 18080, run `python3 launch.py --port 18080` (Windows: `py -3 launch.py --port 18080`). This reapplies the Compose port mapping and prints the new login URL. If your first launch failed because its port was occupied, use `--port 18080 --setup` to finish admin setup. Update any SSH tunnel or reverse proxy to use the new port.

## Upgrade an existing Docker installation

Use the same Docker context, Compose project and installation folder. The default container is `rocketflyiii-rocketflyiii-1`. The named volume mounted at `/data` holds the local database. Never run `docker compose down -v` during an upgrade.

1. Record the running release and image ID with `docker inspect --format "{{.Config.Image}} {{.Image}}" rocketflyiii-rocketflyiii-1`. If using stable, identify the matching versioned release before proceeding. Keep the old image.
2. Stop the app with `docker stop rocketflyiii-rocketflyiii-1`. Copy the entire installation folder, including connection.json, into a new private backup directory. From that directory run `docker cp rocketflyiii-rocketflyiii-1:/data ./data`. Verify the files are present and protect the backup like a password. Test restoration on an isolated Docker host. Start the original container with `docker start rocketflyiii-rocketflyiii-1`.
3. From the target release's local ZIP, copy launch.py and compose.yaml into the original folder. Preserve connection.json and any custom Compose settings, especially the volume and project name.
4. Run `python3 launch.py --upgrade v0.2.0` (Windows `py -3 launch.py --upgrade v0.2.0`), substituting a published tag. The launcher pulls the image, saves the tag, replaces the app and waits for the local setup page to respond. A saved tag overrides ROCKETFLY_TAG in the shell. Use `--upgrade stable` to follow stable again.
5. Check the printed image tag and ID against the intended release. Sign in at the printed URL with an existing profile. Verify preferences, Firefly connectivity and account and budget grants with a restricted role. Stop if first-time setup appears.

### Recovery

A failed pull leaves the saved tag unchanged. If startup or a database migration fails, check `docker logs --tail 100 rocketflyiii-rocketflyiii-1` locally. The selected tag remains saved. Retry with the same version after fixing the cause. If the new image may have changed the database, restore the pre-upgrade snapshot before running the old image.

Stop the app. Restore the saved installation folder and use the recorded versioned image in compose.yaml. For the default installation, give the top-level profiles volume a fresh unused name with `profiles: {name: rocketflyiii_restored}`. Create that volume with `docker volume create rocketflyiii_restored`. From the backup folder run the following, substituting the recorded image ID for OLD_IMAGE_ID.

```sh
docker create --name rf-restore -v rocketflyiii_restored:/data OLD_IMAGE_ID
docker cp ./data/. rf-restore:/data/
docker rm rf-restore
```

Check that restored files are writable by the application user. Run the restored launcher from the original installation folder and repeat the sign-in and permissions checks. Keep the failed volume untouched for investigation. Changes made after the snapshot are absent from the restored database. Firefly III data is unaffected.
