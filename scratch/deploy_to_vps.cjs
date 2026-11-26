const { Client } = require('ssh2');
const fs = require('fs');
const path = require('path');

const envContent = fs.readFileSync(path.resolve(__dirname, '../server/.env'), 'utf8');

const conn = new Client();

function runCommand(command, description) {
  return new Promise((resolve, reject) => {
    console.log(`\n======================================================`);
    console.log(`[START] ${description}`);
    console.log(`Command: ${command.slice(0, 80)}...`);
    console.log(`======================================================`);

    conn.exec(command, (err, stream) => {
      if (err) return reject(err);
      
      stream.on('close', (code, signal) => {
        if (code === 0) {
          console.log(`[OK] ${description} completed successfully.`);
          resolve();
        } else {
          console.error(`[FAIL] ${description} exited with code: ${code}`);
          reject(new Error(`${description} failed with code ${code}`));
        }
      });

      stream.on('data', (data) => {
        process.stdout.write(data);
      });

      stream.stderr.on('data', (data) => {
        process.stderr.write(data);
      });
    });
  });
}

function uploadFile(remotePath, content) {
  return new Promise((resolve, reject) => {
    conn.sftp((err, sftp) => {
      if (err) return reject(err);
      const stream = sftp.createWriteStream(remotePath);
      stream.on('close', () => {
        console.log(`[OK] SFTP uploaded file to ${remotePath}`);
        resolve();
      });
      stream.on('error', (err) => reject(err));
      stream.end(content);
    });
  });
}

async function main() {
  conn.on('ready', async () => {
    console.log('Connected via SSH to HostBrr VPS (5.175.171.23)');

    try {
      // 1. Swap
      await runCommand(
        `if [ ! -f /swapfile ]; then
           fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048
           chmod 600 /swapfile
           mkswap /swapfile
           swapon /swapfile
           echo '/swapfile none swap sw 0 0' >> /etc/fstab
         fi
         free -h`,
        'Configure 2GB Swap Memory'
      );

      // 2. Package dependencies & Node.js 20 LTS
      await runCommand(
        `export DEBIAN_FRONTEND=noninteractive
         apt-get update -y
         apt-get install -y curl wget git ufw software-properties-common ca-certificates gnupg build-essential nginx certbot python3-certbot-nginx
         if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d'.' -f1 | tr -d 'v')" -lt 18 ]; then
           mkdir -p /etc/apt/keyrings
           curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg --yes
           echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_20.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
           apt-get update -y
           apt-get install -y nodejs
         fi
         if ! command -v pm2 >/dev/null 2>&1; then
           npm install -g pm2
           pm2 startup systemd -u root --hp /root || true
         fi
         node -v && npm -v && pm2 -v && nginx -v`,
        'Install Node.js 20, PM2, and Nginx'
      );

      // 3. Clone Repository
      await runCommand(
        `mkdir -p /var/www
         if [ ! -d /var/www/polarshield/.git ]; then
           git clone https://github.com/hamzaelhajjam01/CASITE.git /var/www/polarshield
         else
           cd /var/www/polarshield && git fetch origin && git reset --hard origin/main
         fi`,
        'Clone PolarShield repository to /var/www/polarshield'
      );

      // 4. Upload production .env
      console.log('Uploading server/.env to VPS...');
      await uploadFile('/var/www/polarshield/server/.env', envContent);

      // 5. Run deploy.sh with skip-ssl initially (until DNS points to this IP)
      await runCommand(
        `cd /var/www/polarshield
         chmod +x deploy.sh setup-hostbrr.sh
         sudo bash deploy.sh --domain polarshieldbrokerage.ca --email contact@polarshieldbrokerage.ca --skip-ssl`,
        'Run deploy.sh (Build frontend, build backend, configure Nginx & PM2)'
      );

      console.log('\n🎉 ALL DEPLOYMENT STEPS COMPLETED ON HOSTBRR VPS!');
      conn.end();
    } catch (err) {
      console.error('Deployment error:', err);
      conn.end();
    }
  }).connect({
    host: '5.175.171.23',
    port: 22,
    username: 'root',
    password: 'z2fq8cWP5GDwW336kHuH',
    readyTimeout: 30000,
  });
}

main();
