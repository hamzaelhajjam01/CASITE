const { Client } = require('ssh2');

const conn = new Client();
conn.on('ready', () => {
  conn.exec('nslookup polarguardbrokerage.ca 8.8.8.8; nslookup polarshieldbrokerage.ca 8.8.8.8', (err, stream) => {
    if (err) throw err;
    stream.on('close', () => conn.end())
      .on('data', (data) => console.log('STDOUT: ' + data))
      .stderr.on('data', (data) => console.log('STDERR: ' + data));
  });
}).connect({
  host: '5.175.171.23',
  port: 22,
  username: 'root',
  password: 'z2fq8cWP5GDwW336kHuH',
  readyTimeout: 15000,
});
