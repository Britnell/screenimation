// Measures how fast this device calculates, so the server can make the fastest one the master.

const rounds = 5; // the first ones are slower, so only the best one counts
const startDelay = 1000; // so loading the page doesn't get in the way (ms)

// Jumps around in an array, with decisions and decimals, like the heavier patterns do. That separates fast and slow
// phones much better than only calculating. The worker gets this function as text, so it can't use anything from
// outside. Old phones don't support modules in workers.
function runRound() {
	const roundTime = 50; // ms. Fixed, so slow phones don't take longer
	const stepsPerCheck = 10_000;
	const table = new Int32Array(1 << 17); // 512 KB, too much for the small caches of cheap phones
	let x = 1;
	let sum = 0;

	function calculate() {
		for (let i = 0; i < stepsPerCheck; i++) {
			x ^= x << 13;
			x ^= x >>> 17;
			x ^= x << 5;
			const index = x & (table.length - 1);
			const value = table[index];
			if ((value ^ x) & 64) table[index] = value + x;
			else sum += Math.sqrt(value & 1023);
		}
	}

	const start = performance.now();
	let steps = 0;
	let time = 0;
	while (time < roundTime) {
		calculate();
		steps += stepsPerCheck;
		time = performance.now() - start;
	}
	// Uses the sum, or the browser could skip calculating it.
	return sum < 0 ? 0 : steps / time / 1000;
}

// In million steps per second. Takes about a quarter of a second, in a worker so the animation keeps running.
export async function measureSpeed() {
	await new Promise((resolve) => setTimeout(resolve, startDelay));
	const code = `
		const runRound = ${runRound};
		let best = 0;
		for (let i = 0; i < ${rounds}; i++) best = Math.max(best, runRound());
		postMessage(best);`;
	const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
	const worker = new Worker(url);
	try {
		return await new Promise<number>((resolve, reject) => {
			worker.onmessage = ({ data }) => resolve(data);
			worker.onerror = () => reject(new Error("Couldn't measure the speed of this device"));
		});
	} finally {
		worker.terminate();
		URL.revokeObjectURL(url);
	}
}
