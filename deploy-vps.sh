#!/bin/bash

# Collab AI VPS Deployment Script (for server with existing services)
# This script avoids port conflicts with your existing services

set -e

echo "🚀 Deploying Collab AI to VPS with existing services..."

# Configuration
DEPLOY_DIR="/opt/COLLAB_AI"
REPO_URL="https://github.com/sumpter32/COLLAB_AI.git"

# Check for required tools
command -v docker >/dev/null 2>&1 || { echo "Docker is required but not installed. Aborting." >&2; exit 1; }
command -v docker-compose >/dev/null 2>&1 || { echo "Docker Compose is required but not installed. Aborting." >&2; exit 1; }
command -v git >/dev/null 2>&1 || { echo "Git is required but not installed. Aborting." >&2; exit 1; }

# Clone or update repository
if [ -d "$DEPLOY_DIR" ]; then
    echo "📥 Updating repository..."
    cd $DEPLOY_DIR
    git pull origin main
else
    echo "📥 Cloning repository..."
    git clone $REPO_URL $DEPLOY_DIR
    cd $DEPLOY_DIR
fi

# Setup environment file
if [ ! -f .env ]; then
    echo "⚙️ Creating .env file..."
    cat > .env << 'EOF'
# Security
JWT_SECRET=$(openssl rand -base64 64 | tr -d '\n')
POSTGRES_PASSWORD=$(openssl rand -base64 32 | tr -d '\n')

# Your VPS IP or domain
DOMAIN=YOUR_VPS_IP
VITE_API_URL=http://YOUR_VPS_IP:3456
VITE_WS_URL=ws://YOUR_VPS_IP:3456

# Open WebUI (using your existing instance)
OPENAI_BASE_URL=http://localhost:3008/v1
OPENAI_API_KEY=local

# Frontend URL for CORS
FRONTEND_URL=http://YOUR_VPS_IP:5173

# Context limits
CONTEXT_MAX_INPUT_TOKENS=3072
EOF

    echo ""
    echo "⚠️  IMPORTANT: Edit .env file now:"
    echo "    1. Replace YOUR_VPS_IP with your actual VPS IP"
    echo "    2. Optionally update other settings"
    echo ""
    read -p "Press enter after updating .env file..."
fi

# Check for port conflicts
echo "🔍 Checking for port conflicts..."
ports_in_use=$(docker ps --format "table {{.Ports}}" | grep -oE '[0-9]+' | sort -u)

if echo "$ports_in_use" | grep -q "^3456$"; then
    echo "❌ Port 3456 is already in use. Please edit docker-compose.prod.yml and change the API port."
    exit 1
fi

if echo "$ports_in_use" | grep -q "^5173$"; then
    echo "❌ Port 5173 is already in use. Please edit docker-compose.prod.yml and change the frontend port."
    exit 1
fi

# Build and start services using production compose file
echo "🔨 Building services..."
docker-compose -f docker-compose.prod.yml build

echo "🚀 Starting services..."
docker-compose -f docker-compose.prod.yml up -d

# Wait for services to be healthy
echo "⏳ Waiting for services to be ready..."
sleep 15

# Check service status
echo "✅ Checking service status..."
docker-compose -f docker-compose.prod.yml ps

# Get VPS IP
VPS_IP=$(hostname -I | awk '{print $1}')

echo ""
echo "🎉 Deployment complete!"
echo ""
echo "📍 Access points:"
echo "   - Frontend: http://${VPS_IP}:5173"
echo "   - API: http://${VPS_IP}:3456"
echo "   - Open WebUI (existing): http://${VPS_IP}:3008"
echo ""
echo "🔧 Your existing services are still running:"
echo "   - Portainer: http://${VPS_IP}:9443"
echo "   - N8N: http://${VPS_IP}:5678"
echo "   - Nextcloud: http://${VPS_IP}:8085"
echo "   - Gitea: http://${VPS_IP}:3001"
echo "   - And all others..."
echo ""
echo "📝 Management commands:"
echo "   cd $DEPLOY_DIR"
echo "   docker-compose -f docker-compose.prod.yml logs -f    # View logs"
echo "   docker-compose -f docker-compose.prod.yml down       # Stop services"
echo "   docker-compose -f docker-compose.prod.yml restart    # Restart services"
echo "   docker-compose -f docker-compose.prod.yml ps         # Check status"
echo ""
echo "🔐 First admin setup:"
echo "   1. Register first user at http://${VPS_IP}:5173"
echo "   2. Make them admin:"
echo "      docker exec -it collab-postgres psql -U collab -d collab"
echo "      UPDATE users SET role = 'admin' WHERE email = 'your@email.com';"
echo "      \q"