#!/usr/bin/env bash
# Dry run by default. Use a dedicated SSH public key and a /32 operator address.
set -euo pipefail
: "${AWS_PROFILE:?}" "${ADMIN_IP:?}" "${SSH_PUBLIC_KEY:?}"
export AWS_REGION=us-east-1
[[ $ADMIN_IP =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]
ssh-keygen -lf "$SSH_PUBLIC_KEY" >/dev/null
image=$(aws ec2 describe-images --owners amazon --filters 'Name=name,Values=al2023-ami-2023*-kernel-6.1-x86_64' \
  --query 'sort_by(Images,&CreationDate)[-1].ImageId' --output text)
[[ $image == ami-* ]]
args=(--image-id "$image" --instance-type t3.large --credit-specification CpuCredits=standard
 --metadata-options HttpTokens=required,HttpPutResponseHopLimit=1
 --block-device-mappings 'DeviceName=/dev/xvda,Ebs={VolumeSize=40,VolumeType=gp3,Encrypted=true,DeleteOnTermination=true}'
 --tag-specifications 'ResourceType=instance,Tags=[{Key=Name,Value=openpanel-pilot}]'
 'ResourceType=volume,Tags=[{Key=Name,Value=openpanel-pilot}]'
 --instance-initiated-shutdown-behavior stop --client-token conf-openpanel-pilot-v1)
if [[ ${1:-} != launch ]]; then
  aws ec2 run-instances --dry-run "${args[@]}"
  exit
fi
[[ $(aws sts get-caller-identity --query Account --output text) == "${EXPECTED_ACCOUNT:?}" ]]
group=$(aws ec2 create-security-group --group-name conf-openpanel-pilot --description 'Isolated pilot HTTPS' --output text --query GroupId)
echo "Security group $group"
for port in 80 443; do
  aws ec2 authorize-security-group-ingress --group-id "$group" --protocol tcp --port "$port" --cidr 0.0.0.0/0 >/dev/null
done
aws ec2 authorize-security-group-ingress --group-id "$group" --protocol tcp --port 22 --cidr "$ADMIN_IP/32" >/dev/null
init=$(mktemp)
trap 'unlink "$init"' EXIT
cat > "$init" <<'INIT'
#!/bin/bash
set -eu
mkdir -p /home/ec2-user/.ssh
touch /home/ec2-user/.ssh/authorized_keys
chown -R ec2-user:ec2-user /home/ec2-user/.ssh
chmod 700 /home/ec2-user/.ssh
chmod 600 /home/ec2-user/.ssh/authorized_keys
systemd-run --on-active=16d --unit=pilot-stop /usr/bin/systemctl poweroff
INIT
printf '%s\n' "echo '$(cut -d' ' -f1,2 "$SSH_PUBLIC_KEY")' >> /home/ec2-user/.ssh/authorized_keys" >> "$init"
cat >> "$init" <<'INIT'
dnf install -y docker git python3-pyyaml
systemctl enable --now docker
mkdir -p /usr/local/lib/docker/cli-plugins
cd /usr/local/lib/docker/cli-plugins
url=https://github.com/docker/compose/releases/download/v2.39.4/docker-compose-linux-x86_64
curl -fsSLO "$url"
curl -fsSL "$url.sha256" | sha256sum -c -
chmod +x docker-compose-linux-x86_64
ln -s docker-compose-linux-x86_64 docker-compose
INIT
aws ec2 run-instances "${args[@]}" --security-group-ids "$group" --user-data "file://$init" --query 'Instances[].InstanceId'
