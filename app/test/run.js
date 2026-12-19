for (const f of require('fs').readdirSync(__dirname).filter(f => f.endsWith('.test.js'))) require('./' + f);
