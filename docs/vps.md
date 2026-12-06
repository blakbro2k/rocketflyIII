# Host Rocketfly III on an Ubuntu 24.04 VPS

Use a dedicated hostname, SSH with sudo, and a local Linux Docker Engine on amd64 or arm64. The example uses rocket.example.org and port 18080. Replace the hostname throughout. Keep the application bound to 127.0.0.1. Rocketfly III reads Firefly III through its API.

## Install over SSH

Install [Docker Engine with Compose](https://docs.docker.com/engine/install/ubuntu/). Run the launcher as a trusted operator with Docker access, which is equivalent to root access.

```sh
sudo systemctl enable --now docker
sudo apt update
sudo apt install python3 curl unzip nginx certbot python3-certbot-nginx
umask 077
mkdir ~/rocketflyiii &&
cd ~/rocketflyiii &&
curl -fL https://github.com/blakbro2k/rocketflyIII/releases/latest/download/rocketflyiii-local.zip -o local.zip &&
unzip local.zip &&
python3 launch.py --no-browser
```

Enter the HTTPS URL of the intended Firefly instance, its personal access token and port 18080. Keep connection.json private. Check `docker port rocketflyiii-rocketflyiii-1` reports only 127.0.0.1:18080.

Before exposing the site, run this in a second terminal on your PC, substituting your SSH login and VPS address.

```sh
ssh -N -L 127.0.0.1:18080:127.0.0.1:18080 user@vps
```

Open http://127.0.0.1:18080/setup.html on your PC. Enter the terminal token and create the first System Admin. If the token expires, run `python3 launch.py --setup` in the installation folder. Close the tunnel when finished.

## HTTPS with nginx

Point the DNS A record at the VPS. Publish AAAA only if IPv6 works. Allow TCP 80 and 443 in the host and provider firewalls, keep SSH access restricted and leave 18080 closed. Use a VPN or allowlist if the site should be private.

Create a new /etc/nginx/sites-available/rocketflyiii file with the following temporary site. Stop if the hostname or file already exists.

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name rocket.example.org;
    location / { return 404; }
}
```

```sh
sudo ln -s /etc/nginx/sites-available/rocketflyiii /etc/nginx/sites-enabled/rocketflyiii &&
sudo nginx -t && sudo systemctl reload nginx &&
sudo certbot --nginx --redirect -d rocket.example.org
```

After issuance, replace the temporary location in the HTTPS server block only. Keep the HTTP redirect and Certbot settings.

```nginx
location / {
    proxy_pass http://127.0.0.1:18080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Forwarded-Port 443;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header Forwarded "";
}
```

```sh
sudo nginx -t && sudo systemctl reload nginx
sudo systemctl enable --now certbot.timer
sudo certbot renew --dry-run
```

Verify HTTP redirects to HTTPS and the browser trusts the certificate. Sign in at https://rocket.example.org/login and verify accounts and role restrictions. Keep port 80 available for renewal.

## Operation and troubleshooting

- Docker starts on boot. Compose uses unless-stopped. After a planned reboot check `systemctl status docker nginx`, `docker ps -a` and the HTTPS login. Confirm the original profiles and grants remain. If manually stopped, run `docker start rocketflyiii-rocketflyiii-1`.
- For a 502, run `curl -I http://127.0.0.1:18080/setup.html` and `docker logs --tail 100 rocketflyiii-rocketflyiii-1`. Check /var/log/nginx/error.log locally. Redact credentials and financial details before sharing errors.
- For port conflicts choose another free port during installation or run `python3 launch.py --port 18081` for an existing install. Update the proxy and tunnel to match and validate nginx before reloading.
- For missing Firefly data verify the URL is reachable from Docker, certificate validity, token permissions and profile grants. Container localhost refers to Rocketfly III itself.
- For certificate failures check public DNS, IPv6 routing, port 80, duplicate server names and the Certbot renewal timer.

Follow the [backup, upgrade and recovery procedure](../distribution/README.md#upgrade-an-existing-docker-installation). Preserve the named profiles volume mounted at /data, private installation folder and nginx configuration. Keep encrypted backups off the VPS and test restoration before upgrading.
