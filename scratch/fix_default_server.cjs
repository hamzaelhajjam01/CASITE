const { Client } = require('ssh2');

const conn = new Client();
conn.on('ready', () => {
  conn.exec(
    `ls -la /etc/nginx/sites-enabled/
     sed -i 's/listen 80;/listen 80 default_server;/g' /etc/nginx/sites-available/polarshieldbrokerage.ca
     sed -i 's/listen \\[::\\]:80;/listen \\[::\\]:80 default_server;/g' /etc/nginx/sites-available/polarshieldbrokerage.ca
     nginx -t && systemctl reload nginx
     curl -sI http://5.175.171.23 | head -n 8`,
    (err, stream) => {
      if (err) throw err;
      stream.on('close', () => conn.end())
        .on('data', (d) => process.stdout.write(d))
        .stderr.on('data', (d) => process.stderr.write(d));
    }
  );
}).connect({
  host: '5.175.171.23',
  port: 22,
  username: 'root',
  password: 'z2fq8cWP5GDwW336kHuH',
  readyTimeout: 15000,
});
