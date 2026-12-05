#!/usr/bin/env bash
set -eo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SIM_DIR="${SCRIPT_DIR}/tools/sim"
COMPOSE_FILE="${SIM_DIR}/docker-compose.sim.yml"
SSH_KEY="${SIM_DIR}/ssh-key/id_ed25519"

# Color definitions
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m' # No Color

ensure_prerequisites() {
  if ! command -v docker >/dev/null 2>&1; then
    echo -e "${RED}Error: Docker is not installed or not in PATH.${NC}" >&2
    exit 1
  fi

  if [ ! -f "${SSH_KEY}" ]; then
    echo -e "${CYAN}🔑 Generating ephemeral simulation SSH keypair...${NC}"
    mkdir -p "$(dirname "${SSH_KEY}")"
    ssh-keygen -t ed25519 -N "" -f "${SSH_KEY}" -C "bedrock-forge-sim" >/dev/null
  fi
  chmod 600 "${SSH_KEY}" 2>/dev/null || true

  # Ensure bedrock-forge_default network exists
  if ! docker network inspect bedrock-forge_default >/dev/null 2>&1; then
    echo -e "${YELLOW}Network 'bedrock-forge_default' not found. Starting main stack first...${NC}"
    docker compose up -d
  fi
}

cmd_up() {
  ensure_prerequisites
  echo -e "${CYAN}🚀 Starting Bedrock Forge Simulation Target Container...${NC}"
  docker compose -f "${COMPOSE_FILE}" up -d --build

  echo -e "${CYAN}⏳ Waiting for simulation target to become healthy...${NC}"
  for i in $(seq 1 30); do
    STATUS=$(docker inspect -f '{{.State.Health.Status}}' bedrock-forge-sim-target 2>/dev/null || echo "starting")
    if [ "${STATUS}" = "healthy" ]; then
      echo -e "${GREEN}✅ Simulation target is healthy!${NC}"
      break
    fi
    sleep 1
  done

  cmd_status
}

cmd_down() {
  echo -e "${CYAN}🛑 Stopping Simulation Target Container...${NC}"
  docker compose -f "${COMPOSE_FILE}" down
  echo -e "${GREEN}Simulation target stopped.${NC}"
}

cmd_restart() {
  cmd_down
  cmd_up
}

cmd_seed() {
  ensure_prerequisites
  echo -e "${CYAN}🌱 Seeding Simulation Server, Project, and Environments...${NC}"
  node "${SIM_DIR}/seed.mjs"
}

cmd_test() {
  ensure_prerequisites
  echo -e "${CYAN}🧪 Running Simulation Verification Suite...${NC}"
  node "${SIM_DIR}/verify-sim.mjs"
}

cmd_ssh() {
  ensure_prerequisites
  echo -e "${CYAN}🔌 Connecting to Simulation Target via SSH (port 52222)...${NC}"
  ssh -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -i "${SSH_KEY}" -p 52222 root@127.0.0.1 "$@"
}

cmd_logs() {
  docker compose -f "${COMPOSE_FILE}" logs -f sim-target
}

cmd_status() {
  echo ""
  echo -e "${CYAN}=======================================================${NC}"
  echo -e "${CYAN}      Bedrock Forge Local Simulation Status            ${NC}"
  echo -e "${CYAN}=======================================================${NC}"

  if docker inspect bedrock-forge-sim-target >/dev/null 2>&1; then
    CONTAINER_STATUS=$(docker inspect -f '{{.State.Status}}' bedrock-forge-sim-target 2>/dev/null || echo "unknown")
    HEALTH_STATUS=$(docker inspect -f '{{.State.Health.Status}}' bedrock-forge-sim-target 2>/dev/null || echo "none")
    echo -e "Container:   ${GREEN}bedrock-forge-sim-target${NC} (${CONTAINER_STATUS}, health: ${HEALTH_STATUS})"
  else
    echo -e "Container:   ${RED}Not running${NC} (run './sim.sh up' to start)"
  fi

  echo ""
  echo -e "${YELLOW}🌐 Local Web Sites:${NC}"
  echo -e "   • Production WordPress:   ${GREEN}http://localhost:58080${NC} (/var/www/prod)"
  echo -e "   • Staging WordPress:      ${GREEN}http://localhost:58081${NC} (/var/www/stage)"
  echo -e "   • Roots Bedrock:          ${GREEN}http://localhost:58082${NC} (/var/www/bedrock/web)"
  echo -e "   • Bedrock Forge Dashboard:${GREEN}http://localhost:3002${NC}"
  echo ""
  echo -e "${YELLOW}🔑 Remote Connection:${NC}"
  echo -e "   • SSH Port:               ${GREEN}52222${NC} (Host: 127.0.0.1, User: root)"
  echo -e "   • SSH Key:                ${GREEN}tools/sim/ssh-key/id_ed25519${NC}"
  echo -e "   • Internal Docker Host:   ${GREEN}sim-target:22${NC}"
  echo -e "   • Quick SSH command:      ${CYAN}./sim.sh ssh${NC}"
  echo -e "${CYAN}=======================================================${NC}"
  echo ""
}

cmd_help() {
  echo "Bedrock Forge Simulation CLI"
  echo ""
  echo "Usage: ./sim.sh [command]"
  echo ""
  echo "Commands:"
  echo "  up, start       Build and start the simulated VPS container in the background"
  echo "  down, stop      Stop and remove the simulation container"
  echo "  restart         Restart the simulation container"
  echo "  seed            Seed the simulation server, project, and environments into Forge DB"
  echo "  test, verify    Run the automated end-to-end verification checklist"
  echo "  ssh [cmd]       Open an SSH session or run a command on the simulation container"
  echo "  logs            Follow simulation container logs"
  echo "  status          Show container status, health, and access URLs"
  echo "  help            Display this help message"
  echo ""
}

case "${1:-status}" in
  up|start)
    cmd_up
    ;;
  down|stop)
    cmd_down
    ;;
  restart)
    cmd_restart
    ;;
  seed)
    cmd_seed
    ;;
  test|verify)
    cmd_test
    ;;
  ssh)
    shift
    cmd_ssh "$@"
    ;;
  logs)
    cmd_logs
    ;;
  status)
    cmd_status
    ;;
  help|-h|--help)
    cmd_help
    ;;
  *)
    echo -e "${RED}Unknown command: $1${NC}"
    cmd_help
    exit 1
    ;;
esac
