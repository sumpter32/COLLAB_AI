#!/bin/bash

# Collab AI Deployment Script
# Usage: ./deploy.sh [production|staging]

set -e

ENVIRONMENT=${1:-production}
DEPLOY_DIR="/opt/COLLAB_AI"
REPO_URL="https://github.com/sumpter32/COLLAB_AI.git"

echo "🚀 Deploying Collab AI to $ENVIRONMENT..."

# Update system
echo "📦 Updating system packages..."
sudo apt-get update
sudo apt-get upgrade -y

# Install Docker if not present
if ! command -v docker &> /dev/null; then
    echo "🐳 Installing Docker..."
    curl -fsSL https://get.docker.com -o get-docker.sh
    sudo sh get-docker.sh
    sudo usermod -aG docker $USER
    rm get-docker.sh
fi

# Install Docker Compose if not present
if ! command -v docker-compose &> /dev/null; then
    echo "🐳 Installing Docker Compose..."
    sudo curl -L "https://github.com/docker/compose/releases/latest/download/docker-compose-$(uname -s)-$(uname -m)" -o /usr/local/bin/docker-compose
    sudo chmod +x /usr/local/bin/docker-compose
fi

# Install Git if not present
if ! command -v git &> /dev/null; then
    echo "📦 Installing Git..."
    sudo apt-get install -y git
fi

# Clone or update repository
if [ -d "$DEPLOY_DIR" ]; then
    echo "📥 Updating repository..."
    cd $DEPLOY_DIR
    git pull origin main
else
    echo "📥 Cloning repository..."
    sudo git clone $REPO_URL $DEPLOY_DIR
    cd $DEPLOY_DIR
fi

# Set proper permissions
sudo chown -R $USER:$USER $DEPLOY_DIR

# Setup environment
if [ ! -f .env ]; then
    echo "⚙️ Setting up environment..."
    cp .env.example .env
    echo ""
    echo "⚠️  Please edit .env file with your configuration:"
    echo "    - Update JWT_SECRET with a secure random string"
    echo "    - Update POSTGRES_PASSWORD"
    echo "    - Update DOMAIN with your VPS domain/IP"
    echo "    - Update other settings as needed"
    echo ""
    read -p "Press enter after updating .env file..."
fi

# Build and start services
echo "🔨 Building services..."
docker-compose build

echo "🚀 Starting services..."
docker-compose up -d

# Wait for services to be healthy
echo "⏳ Waiting for services to be ready..."
sleep 10

# Check service status
echo "✅ Checking service status..."
docker-compose ps

echo ""
echo "🎉 Deployment complete!"
echo "   Access your application at:"
echo "   - Frontend: http://$(hostname -I | awk '{print $1}'):5173"
echo "   - API: http://$(hostname -I | awk '{print $1}'):3000"
echo "   - Open WebUI: http://$(hostname -I | awk '{print $1}'):3008"
echo ""
echo "📝 Useful commands:"
echo "   - View logs: docker-compose logs -f"
echo "   - Stop services: docker-compose down"
echo "   - Restart services: docker-compose restart"
echo "   - Update deployment: git pull && docker-compose up -d --build"