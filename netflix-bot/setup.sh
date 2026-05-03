#!/bin/bash
# ============================================================
# Naimedia Netflix Bot — Full Auto Setup
# Run on the DigitalOcean droplet as root
# ============================================================

set -e
echo "🚀 Naimedia Netflix Bot Setup"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━"

# 1. Install dependencies
echo "📦 Installing nginx, certbot, pm2..."
apt-get update -y
apt-get install -y nginx certbot python3-certbot-nginx

# Install pm2 globally
npm install -g pm2 2>/dev/null || true

# 2. Kill any existing bot processes
echo "🔄 Stopping old processes..."
fuser -k 3077/tcp 2>/dev/null || true
fuser -k 3078/tcp 2>/dev/null || true
pm2 delete netflix-bot 2>/dev/null || true

# 3. Start bot with pm2
echo "⚡ Starting bot with pm2..."
cd /root/netflix-bot
pm2 start naibot.js --name "netflix-bot" --max-memory-restart 500M
pm2 save

# 4. Auto-start on reboot
pm2 startup systemd -u root --hp /root 2>/dev/null || true
pm2 save

# 5. Configure nginx reverse proxy
echo "🌐 Configuring nginx..."
cat > /etc/nginx/sites-available/netflix-bot << 'NGINX'
server {
    listen 80;
    server_name bot.naimedia.shop;

    location / {
        proxy_pass http://127.0.0.1:3077;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
        proxy_connect_timeout 120s;

        # CORS headers
        add_header Access-Control-Allow-Origin * always;
        add_header Access-Control-Allow-Methods 'GET, POST, OPTIONS' always;
        add_header Access-Control-Allow-Headers 'Content-Type, x-api-key' always;

        if ($request_method = 'OPTIONS') {
            return 204;
        }
    }

    location /dashboard {
        proxy_pass http://127.0.0.1:3078;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
    }
}
NGINX

# Enable the site
ln -sf /etc/nginx/sites-available/netflix-bot /etc/nginx/sites-enabled/
rm -f /etc/nginx/sites-enabled/default 2>/dev/null || true
nginx -t && systemctl restart nginx

# 6. Get SSL certificate (Let's Encrypt)
echo "🔒 Getting SSL certificate..."
certbot --nginx -d bot.naimedia.shop --non-interactive --agree-tos -m admin@naimedia.shop || {
    echo "⚠️  SSL failed — DNS for bot.naimedia.shop must point to this server first!"
    echo "   Add an A record: bot.naimedia.shop → $(curl -s ifconfig.me)"
    echo "   Then re-run: certbot --nginx -d bot.naimedia.shop --non-interactive --agree-tos -m admin@naimedia.shop"
}

# 7. Auto-renew SSL
systemctl enable certbot.timer 2>/dev/null || true

echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "✅ SETUP COMPLETE!"
echo ""
echo "Bot running:     pm2 status"
echo "Bot logs:        pm2 logs netflix-bot"
echo "Bot restart:     pm2 restart netflix-bot"
echo "Dashboard:       http://bot.naimedia.shop/dashboard"
echo "API endpoint:    https://bot.naimedia.shop/rename-profile"
echo ""
echo "⚠️  IMPORTANT: Add DNS A record:"
echo "   bot.naimedia.shop → $(curl -s ifconfig.me)"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
