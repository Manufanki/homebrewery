/**
 * Asset mounts for file mode: a small union file system for images and fonts.
 *
 * Markdown files keep relative links such as `assets/rohan/map.png`. The server decides which
 * real folder such a file comes from by trying a fixed chain of resolvers; the first hit wins:
 *
 *   1. `<markdown folder>/<requestPath>` (the original behaviour)
 *   2. per-brew mounts (`mounts:` in the brew's ```metadata block), in their order
 *   3. folder and global mounts, in configuration order
 *
 * A mount `{ prefix: 'assets', dir: '/somewhere/assets' }` matches when the segment `assets`
 * occurs anywhere in the request path; the part after its first occurrence is looked up in
 * `dir`. So `export/travel/assets/rohan/map.png` becomes `/somewhere/assets/rohan/map.png`.
 *
 * Every candidate gets the same checks as the Markdown folder: it must be a regular file inside
 * its own root (after realpath), no path segment may be a symbolic link, and only image and
 * font extensions are served. Mounts never expose Markdown files.
 *
 * Configuration:
 * - global mounts: `hb_mounts` in config/local.json (an array) or `--hb_mounts` (a JSON string);
 *   relative `dir`s are resolved against the Homebrewery directory.
 * - folder mounts: `.homebrewery.json` in the selected Markdown folder, `{ "mounts": [...] }`;
 *   relative `dir`s are resolved against that file's folder. It is re-read when its mtime
 *   changes; an entry with the same prefix as a global mount replaces that global mount.
 * Invalid entries are logged and skipped; they never stop the server.
 */
import fs from 'node:fs';
import path from 'node:path';

export const ASSET_EXTENSIONS = /\.(png|jpe?g|gif|webp|avif|svg|woff2?|ttf|otf)$/i;
export const MOUNT_CONFIG_FILE = '.homebrewery.json';

const fail = (status, message)=>Object.assign(new Error(message), { status });

// Same rules as the Markdown folder's resolve(): relative POSIX paths without `.`/`..` segments.
export const isSafeRelativePath = (name)=>typeof name === 'string' && name !== ''
	&& !name.includes('\\') && !name.includes('\0') && !name.includes(':')
	&& !path.posix.isAbsolute(name)
	&& name.split('/').every((part)=>part && part !== '.' && part !== '..');

const isValidPrefix = (prefix)=>typeof prefix === 'string' && isSafeRelativePath(prefix) && !prefix.includes('/');

/**
 * Validate a list of mount entries. `baseDir` is used for relative `dir`s. Invalid entries
 * produce a warning (mentioning `source`) and are skipped.
 */
export function parseMounts(value, { baseDir = process.cwd(), source = 'mounts', logger = console } = {}) {
	if(value === undefined || value === null || value === '') return [];
	let entries = value;
	if(typeof entries === 'string') {
		try {
			entries = JSON.parse(entries);
		} catch (error) {
			logger.warn(`Asset mounts in ${source} are not valid JSON and are ignored: ${error.message}`);
			return [];
		}
	}
	if(!Array.isArray(entries)) {
		logger.warn(`Asset mounts in ${source} must be a list of { prefix, dir } entries; ignored.`);
		return [];
	}
	const mounts = [];
	entries.forEach((entry, index)=>{
		const label = `${source} mount #${index + 1}`;
		if(!entry || typeof entry !== 'object' || Array.isArray(entry)) return logger.warn(`Skipping ${label}: expected an object with "prefix" and "dir".`);
		if(!isValidPrefix(entry.prefix)) return logger.warn(`Skipping ${label}: "prefix" must be a single path segment without "/" (got ${JSON.stringify(entry.prefix)}).`);
		if(typeof entry.dir !== 'string' || !entry.dir.trim() || entry.dir.includes('\0')) return logger.warn(`Skipping ${label} (${entry.prefix}): "dir" must be a folder path.`);
		const dir = path.resolve(baseDir, entry.dir.trim());
		let isDirectory = false;
		try { isDirectory = fs.statSync(dir).isDirectory(); } catch {}
		// A missing folder is kept (it may appear later, e.g. a network drive) but reported.
		if(!isDirectory) logger.warn(`Asset mount "${entry.prefix}" (${source}): folder not found: ${dir}`);
		mounts.push({ prefix: entry.prefix, dir, source });
	});
	return mounts;
}

// `override` entries replace entries of `base` with the same prefix (in base's position);
// override entries with new prefixes are appended.
export const mergeMounts = (base, override)=>{
	const overridden = new Set(override.map((mount)=>mount.prefix));
	const placed = new Set();
	const merged = [];
	for (const mount of base) {
		if(!overridden.has(mount.prefix)) merged.push(mount);
		else if(!placed.has(mount.prefix)) {
			placed.add(mount.prefix);
			merged.push(...override.filter((entry)=>entry.prefix === mount.prefix));
		}
	}
	return [...merged, ...override.filter((entry)=>!placed.has(entry.prefix))];
};

/**
 * Look up `segments` below `base`. Returns the real path of a regular file inside `base`,
 * or null when the file is missing, any segment is a symbolic link, or it escapes `base`.
 */
export function findWithin(base, segments) {
	let root;
	try { root = fs.realpathSync(base); } catch { return null; }
	let current = root;
	for (const part of segments) {
		current = path.join(current, part);
		let stats;
		try { stats = fs.lstatSync(current); } catch { return null; }
		if(stats.isSymbolicLink()) return null;
	}
	try {
		if(!fs.statSync(current).isFile()) return null;
		const real = fs.realpathSync(current);
		return real.startsWith(root + path.sep) ? real : null;
	} catch {
		return null;
	}
}

export function createAssetResolver({ root, globalMounts = [], configFile = path.join(root, MOUNT_CONFIG_FILE), logger = console }) {
	let cache = { key: undefined, mounts: [] };

	// Folder mounts from .homebrewery.json, re-read only when the file's mtime/size changes.
	const folderMounts = ()=>{
		let stats;
		try {
			stats = fs.statSync(configFile);
		} catch (error) {
			if(error.code !== 'ENOENT' && cache.key !== error.code) logger.warn(`Cannot read ${configFile}: ${error.message}`);
			cache = { key: error.code, mounts: [] };
			return cache.mounts;
		}
		const key = `${stats.mtimeMs}:${stats.size}`;
		if(cache.key === key) return cache.mounts;
		let mounts = [];
		try {
			const data = JSON.parse(fs.readFileSync(configFile, 'utf8'));
			if(data && typeof data === 'object' && !Array.isArray(data)) mounts = parseMounts(data.mounts, { baseDir: path.dirname(configFile), source: configFile, logger });
			else logger.warn(`${configFile} must contain a JSON object like { "mounts": [...] }; ignored.`);
		} catch (error) {
			logger.warn(`${configFile} is not valid JSON and is ignored: ${error.message}`);
		}
		cache = { key, mounts };
		return mounts;
	};

	const mounts = ()=>mergeMounts(globalMounts, folderMounts());

	/**
	 * Find the real file for `requestPath` (relative to the Markdown folder, `/`-separated).
	 * `brewMounts` (already parsed) are tried after the Markdown folder, before the other mounts.
	 * Returns { file, mount } or null. Throws a 400 error for unsafe paths.
	 */
	const resolveAsset = (requestPath, { brewMounts = [] } = {})=>{
		if(!isSafeRelativePath(requestPath)) throw fail(400, 'Invalid file path.');
		if(!ASSET_EXTENSIONS.test(requestPath)) return null;
		const segments = requestPath.split('/');
		const viaMount = (mount)=>{
			const index = segments.indexOf(mount.prefix);
			if(index < 0 || index === segments.length - 1) return null;
			const file = findWithin(mount.dir, segments.slice(index + 1));
			return file && { file, mount };
		};
		const local = findWithin(root, segments);
		if(local) return { file: local, mount: null };
		for (const mount of [...brewMounts, ...mounts()]) {
			const hit = viaMount(mount);
			if(hit) return hit;
		}
		return null;
	};

	return { resolveAsset, mounts };
}
