# Running the game on your own server

The game runs in Docker, behind the nginx already on the server. nginx handles the domain and
HTTPS (phones only allow the microphone on HTTPS pages, so voice needs it); the container is only
reachable from the server itself, on port 3001.

## First time

1. **Get the code and your settings**

   ```bash
   git clone https://github.com/mohammadrh997/domino.git
   cd domino
   cp .env.example .env
   nano .env        # paste the two Cloudflare relay values (the same ones as on Render)
   ```

2. **Start the game**

   ```bash
   docker compose up -d --build
   curl http://127.0.0.1:3001/health     # should answer "ok"
   ```

3. **Point nginx at it**

   ```bash
   sudo cp deploy/nginx-domino.conf /etc/nginx/sites-available/domino
   sudo nano /etc/nginx/sites-available/domino    # put your domain on the server_name line
   sudo ln -s /etc/nginx/sites-available/domino /etc/nginx/sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   ```

   If your nginx keeps sites in `conf.d/` instead, copy the file there as `domino.conf`. If you
   already have a `map $http_upgrade $connection_upgrade` block somewhere, remove the one in this
   file (nginx refuses the same map twice).

4. **HTTPS**

   If the domain already has a certificate, add your usual `listen 443 ssl` and certificate lines
   to the server block. Otherwise let certbot do it:

   ```bash
   sudo certbot --nginx -d your.domain
   ```

Open `https://your.domain` and play.

## Updating

```bash
cd domino
git pull
docker compose up -d --build
```

A restart ends any game in progress (rooms live in the server's memory), so update between games.

## Useful

```bash
docker compose logs -f      # what the server is saying
docker compose ps           # is it running (and healthy)
docker compose restart      # restart it
docker compose down         # stop it
```

The container starts again on its own after a crash or a server reboot (as long as Docker
itself starts at boot, which it does by default).
