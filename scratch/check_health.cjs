const { Client } = require('ssh2');

const conn = new Client();
conn.on('ready', () => {
  conn.exec(
    `curl -s http://127.0.0.1:3222/api/health
     echo ""
     curl -s -H "Host: polarshieldbrokerage.ca" http://127.0.0.1/api/health
     echo ""
     curl -sI -H "Host: polarshieldbrokerage.ca" http://127.0.0.1/ | head -n 5
     pm2 logs --lines 15 --nostream`,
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
