const fs = require('node:fs');

const notices = ['react', 'react-dom', 'scheduler', 'pretendard'].map(name => {
  const dir = 'node_modules/' + name;
  const { version } = JSON.parse(fs.readFileSync(dir + '/package.json', 'utf8'));
  const license = name === 'pretendard' ? '/dist/LICENSE.txt' : '/LICENSE';
  return name + ' ' + version + '\n\n' + fs.readFileSync(dir + license, 'utf8');
});

fs.writeFileSync('dist/THIRD_PARTY_NOTICES.txt', notices.join('\n\n'));
