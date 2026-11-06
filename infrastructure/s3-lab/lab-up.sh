#!/bin/sh
# SeaweedFS lab node for IronWatch's S3 Workspace: one container on the IronWatch docker network, two data
# directories as two disks (hdd / ssd tags), S3 + filer + IAM APIs reachable from the backend container only.
# Keys are generated once into ~/s3-lab (mode 600) and never printed. See docs/S3-WORKSPACE.md.
set -eu
LAB=${LAB:-$HOME/s3-lab}
# The backend's network (docker inspect nexusbmc-backend), so "s3-lab" resolves from IronWatch
NET=${NET:-nexusbmc_nexusbmc-network}
IMG=${IMG:-chrislusf/seaweedfs:4.50}
mkdir -p "$LAB/data/a" "$LAB/data/b" "$LAB/conf"
docker pull -q "$IMG" >/dev/null 2>&1 || IMG=chrislusf/seaweedfs:latest
if [ ! -f "$LAB/conf/s3.json" ]; then
  AK="lab$(openssl rand -hex 8)"
  SK="$(openssl rand -hex 24)"
  umask 077
  printf '{"identities":[{"name":"admin","credentials":[{"accessKey":"%s","secretKey":"%s"}],"actions":["Admin","Read","Write","List","Tagging"]}]}\n' "$AK" "$SK" > "$LAB/conf/s3.json"
  printf 'AWS_ACCESS_KEY_ID=%s\nAWS_SECRET_ACCESS_KEY=%s\nAWS_DEFAULT_REGION=us-east-1\n' "$AK" "$SK" > "$LAB/aws.env"
  umask 022
  echo "admin key generated into $LAB/aws.env"
fi
docker rm -f s3-lab >/dev/null 2>&1 || true
docker run -d --name s3-lab --restart unless-stopped --network "$NET" \
  -v "$LAB/data:/data" -v "$LAB/conf:/etc/seaweedfs:ro" "$IMG" \
  server -ip=s3-lab -ip.bind=0.0.0.0 -dir=/data/a,/data/b -volume.disk=hdd,ssd -master.port=9333 -volume.port=18080 -volume.max=0,0 \
  -filer -filer.port=8888 -filer.disk=hdd -s3 -s3.port=8333 -s3.config=/etc/seaweedfs/s3.json \
  -iam -iam.port=8111 -metricsPort=0 >/dev/null
echo "s3-lab started ($IMG) on network $NET: s3 http://s3-lab:8333, iam :8111, filer :8888, master :9333"
