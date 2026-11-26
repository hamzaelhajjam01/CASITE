const { Client } = require('ssh2');

const conn = new Client();
conn.on('ready', () => {
  conn.exec(
    `cat /var/www/polarshield/app/src/App.tsx || cat /var/www/polarshield/src/App.tsx || ls -la /var/www/polarshield
     git -C /var/www/polarshield remote -v
     git -C /var/www/polarshield branch -a
     git -C /var/www/polarshield log -n 3 --oneline`,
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
