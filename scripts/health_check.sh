#!/usr/bin/env bash
# 知析 ZhiXi 公网 ECS 健康巡检与自动自愈脚本（建议 crontab 每 5 分钟执行一次）
# 示例：*/5 * * * * /opt/zhixi/scripts/health_check.sh >> /opt/zhixi/logs/health_check.log 2>&1
set -u

TS="$(date '+%Y-%m-%d %H:%M:%S')"
BACKEND_URL="http://127.0.0.1:8000/system/capabilities"
FRONTEND_URL="http://127.0.0.1:3000/companion"

check_http() {
  local url="$1"
  curl -fsS --max-time 8 -o /dev/null -w "%{http_code}" "$url" 2>/dev/null || echo "000"
}

BE_CODE="$(check_http "$BACKEND_URL")"
FE_CODE="$(check_http "$FRONTEND_URL")"
MEM_INFO="$(free -m | awk 'NR==2{printf "mem=%d/%dMB", $3, $2} NR==3{printf " swap=%d/%dMB", $3, $2}')"

if [ "$BE_CODE" != "200" ]; then
  echo "[$TS] [WARN] zhixi-backend unhealthy (HTTP=$BE_CODE, $MEM_INFO) -> restarting"
  systemctl restart zhixi-backend
else
  echo "[$TS] [OK] zhixi-backend HTTP=200 ($MEM_INFO)"
fi

if [ "$FE_CODE" != "200" ]; then
  echo "[$TS] [WARN] zhixi-frontend unhealthy (HTTP=$FE_CODE, $MEM_INFO) -> restarting"
  systemctl restart zhixi-frontend
else
  echo "[$TS] [OK] zhixi-frontend HTTP=200"
fi
