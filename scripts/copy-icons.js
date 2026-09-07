// n8n loads the node icon from dist, and tsc does not copy assets.
const fs = require('fs');
const path = require('path');

const roots = ['nodes', 'credentials'];

for (const root of roots) {
	if (!fs.existsSync(root)) continue;
	const walk = (dir) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				walk(full);
			} else if (/\.(svg|png)$/.test(entry.name)) {
				const target = path.join('dist', full);
				fs.mkdirSync(path.dirname(target), { recursive: true });
				fs.copyFileSync(full, target);
				console.log('copied', full);
			}
		}
	};
	walk(root);
}
