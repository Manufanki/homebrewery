import DB from './server/db.js';
import createApp from './server/app.js';
import config from './server/config.js';
import { createServer as createViteServer } from 'vite';
import { spawn } from 'node:child_process';

const fileMode = config.get('storage_mode') === 'files';
const isDev = config.get('local_environments').includes(config.get('node_env'));

async function start() {
	let vite;

	if(isDev) {
		vite = await createViteServer({
			server  : { middlewareMode: true },
			appType : 'custom',
		});
	}

	if(!fileMode) {
		await DB.connect(config).catch((err)=>{
			console.error('Database connection failed:', err);
			process.exit(1);
		});
	}

	const app = await createApp(vite);

	const PORT = process.env.PORT || config.get('web_port') || 3000;
	const server = app.listen(PORT, fileMode ? '127.0.0.1' : undefined, ()=>{
		const reset = '\x1b[0m'; // Reset to default style
		const bright = '\x1b[1m'; // Bright (bold) style
		const cyan = '\x1b[36m'; // Cyan color
		const underline = '\x1b[4m'; // Underlined style

		console.log(`\n\tserver started at: ${new Date().toLocaleString()}`);
		console.log(`\tserver on port: ${PORT}`);
		console.log(
			`\t${bright + cyan}Open in browser: ${reset}${underline + bright + cyan}http://localhost:${PORT}${reset}\n\n`,
		);
	});
	if(fileMode) app.locals.restartHomebrewery = async ()=>{
		await vite?.close();
		server.close(()=>{
			const replacement = spawn(process.execPath, process.argv.slice(1), {
				cwd: process.cwd(), env: process.env, detached: true, stdio: 'ignore',
			});
			replacement.once('error', (error)=>console.error('Homebrewery restart failed:', error));
			replacement.once('spawn', ()=>{
				replacement.unref();
				process.exit(0);
			});
		});
		server.closeAllConnections();
	};
}

start();
