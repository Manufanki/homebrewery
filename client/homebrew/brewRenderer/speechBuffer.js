export const SPEECH_LOOKAHEAD = 2;

async function requestChunk(text, voice, signal, context) {
	while (true) {
		signal.throwIfAborted();
		const response = await fetch('/api/kokoro/speech', {
			method  : 'POST', headers : { 'Content-Type': 'application/json' }, signal,
			body    : JSON.stringify({ text, voice, ...context }),
		});
		if(response.status === 429) {
			await new Promise((resolve)=>setTimeout(resolve, 1000));
			continue;
		}
		if(!response.ok) throw new Error((await response.json()).message || 'Kokoro unavailable');
		return response.blob();
	}
}

function bufferedAudio(blob) {
	const url = URL.createObjectURL(blob);
	const audio = new Audio(url);
	try {
		audio.preload = 'auto';
		audio.load();
	} catch (error) {
		URL.revokeObjectURL(url);
		throw error;
	}
	return {
		audio,
		dispose : ()=>{
			audio.onended = null;
			audio.onerror = null;
			audio.pause();
			audio.removeAttribute('src');
			audio.load();
			URL.revokeObjectURL(url);
		},
	};
}

export default function createSpeechBuffer(chunks, voice, { fetchChunk = requestChunk, makeAudio = bufferedAudio } = {}) {
	const buffer = {
		chunks,
		voice,
		fetchChunk,
		makeAudio,
		entries  : new Map(),
		position : 0,
		speed    : 1,
		running  : false,
		closed   : false,

		setSpeed(speed) {
			this.speed = speed;
			for (const entry of this.entries.values()) {
				if(entry.media) this.applySpeed(entry.media.audio);
			}
		},

		applySpeed(audio) {
			audio.preservesPitch = true;
			audio.playbackRate = this.speed;
		},

		get(index) {
			if(this.closed) return Promise.reject(new DOMException('Reader stopped.', 'AbortError'));
			this.position = index;
			for (const [position, entry] of this.entries) {
				if(position >= index) continue;
				entry.media?.dispose();
				entry.waiters.forEach(({ reject })=>reject(new DOMException('Chunk skipped.', 'AbortError')));
				this.entries.delete(position);
			}
			if(this.loadingIndex < index) this.controller?.abort();
			const entry = this.entry(index);
			if(entry.media) {
				this.pump();
				return Promise.resolve(entry.media.audio);
			}
			if(entry.error) return Promise.reject(entry.error);
			const result = new Promise((resolve, reject)=>entry.waiters.push({ resolve, reject }));
			this.pump();
			return result;
		},

		entry(index) {
			if(!this.entries.has(index)) this.entries.set(index, { state: 'queued', waiters: [] });
			return this.entries.get(index);
		},

		async pump() {
			if(this.running || this.closed) return;
			this.running = true;
			try {
				while (!this.closed) {
					const end = Math.min(this.chunks.length - 1, this.position + SPEECH_LOOKAHEAD);
					let index = this.position;
					while (index <= end && this.entries.get(index)?.state !== 'queued' && this.entries.has(index)) index++;
					if(index > end) break;
					const entry = this.entry(index);
					entry.state = 'loading';
					this.loadingIndex = index;
					this.controller = new AbortController();
					try {
						const before = this.chunks[index - 1]?.trim().split(/\s+/).at(-1) || '';
						const after = this.chunks[index + 1]?.trim().split(/\s+/)[0] || '';
						const context = { context_before: before.length <= 80 ? before : '', context_after: after.length <= 80 ? after : '' };
						const blob = await this.fetchChunk(this.chunks[index], this.voice, this.controller.signal, context);
						if(this.closed || index < this.position) continue;
						entry.media = this.makeAudio(blob);
						this.applySpeed(entry.media.audio);
						entry.state = 'ready';
						entry.waiters.forEach(({ resolve })=>resolve(entry.media.audio));
					} catch (error) {
						entry.state = 'failed';
						entry.error = error;
						entry.waiters.forEach(({ reject })=>reject(error));
					} finally {
						entry.waiters = [];
					}
				}
			} finally {
				this.running = false;
				this.controller = null;
				this.loadingIndex = undefined;
			}
		},

		close() {
			this.closed = true;
			this.controller?.abort();
			for (const entry of this.entries.values()) {
				entry.media?.dispose();
				entry.waiters.forEach(({ reject })=>reject(new DOMException('Reader stopped.', 'AbortError')));
				entry.waiters = [];
			}
			this.entries.clear();
		},
	};
	return buffer;
}