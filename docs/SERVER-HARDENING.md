# IronWatch server hardening (VPS 163.227.190.66)

Run these as **root** (or with sudo) on the VPS. Findings from 24 Oct 2026: SSH allows root login, password login is probably on, fail2ban is not running.

> **Do not close your current SSH window until step 3 is tested in a second window.** If something is wrong you can still undo it from the open session.

## 1. Give `nexusadmin` sudo (it already logs in with an SSH key)

```bash
usermod -aG sudo nexusadmin
passwd nexusadmin          # choose a strong password: it is asked for sudo only, never for SSH
```

Test in a **new** terminal from your laptop:

```bash
ssh nexusadmin@163.227.190.66
sudo -v                    # must accept the password
```

## 2. SSH: keys only, no root

```bash
cat > /etc/ssh/sshd_config.d/10-hardening.conf <<'EOF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
MaxAuthTries 3
LoginGraceTime 30
AllowUsers nexusadmin
EOF
sshd -t && systemctl reload ssh
```

`sshd -t` checks the file first; if it prints an error, fix it before reloading.

## 3. Test before closing anything

From a **new** terminal: `ssh nexusadmin@163.227.190.66` must work; `ssh root@163.227.190.66` must be refused.

## 4. fail2ban (blocks addresses that keep guessing)

```bash
apt-get update && apt-get install -y fail2ban
cat > /etc/fail2ban/jail.d/sshd.local <<'EOF'
[sshd]
enabled  = true
maxretry = 5
findtime = 10m
bantime  = 1h
EOF
systemctl enable --now fail2ban
fail2ban-client status sshd
```

## 5. Firewall: SSH from the office only

Replace `OFFICE_IP` with Webyne's office / VPN public IP (more than one: repeat the line).

```bash
ufw allow from OFFICE_IP to any port 22 proto tcp
ufw allow 80,443,8443/tcp
ufw default deny incoming
ufw default allow outgoing
ufw enable
ufw status verbose
```

Note: ports published by Docker (8080, 9443) are not controlled by ufw. Those two are closed in IronWatch's own configuration instead (development task), because IronWatch is used on 8443 only.

## 6. Keep the system updated

Automatic security updates are already on (`unattended-upgrades` is active). Check once a month:

```bash
apt list --upgradable 2>/dev/null | grep -i security
```

## Undo (only if needed, from the still-open session)

```bash
rm /etc/ssh/sshd_config.d/10-hardening.conf && systemctl reload ssh
ufw disable
```
