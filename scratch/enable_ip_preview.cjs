const { Client } = require('ssh2');

const conn = new Client();
conn.on('ready', () => {
  conn.exec(
    `sed -i 's/server_name polarshieldbrokerage.ca www.polarshieldbrokerage.ca;/server_name polarshieldbrokerage.ca www.polarshieldbrokerage.ca 5.175.171.23 _;/g' /etc/nginx/sites-available/polarshieldbrokerage.ca
     rm -f /etc/nginx/sites-enabled/default
     nginx -t && systemctl reload nginx
     curl -sI http://5.175.171.23 | head -n 5`,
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
