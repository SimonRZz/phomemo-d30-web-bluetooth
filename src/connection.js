const SERVICE_UUID = "0000ff00-0000-1000-8000-00805f9b34fb";
const CHAR_UUID = "0000ff02-0000-1000-8000-00805f9b34fb";
const STORAGE_KEY = "phomemo-d30-device-id";

const CONNECT_ATTEMPTS = 3;
const CONNECT_TIMEOUT_MS = 10000;
const ADVERTISEMENT_TIMEOUT_MS = 5000;
const RETRY_DELAY_MS = 1000;
// Long enough to finish printing buffered data and to reuse the link for the next label
const IDLE_DISCONNECT_MS = 10000;

let device = null;
let characteristic = null;
let idleTimer = null;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Rejects if the promise takes too long. On macOS, Bluetooth calls can stay pending forever.
 *
 * @template T
 * @param {Promise<T>} promise
 * @param {number} ms
 * @param {string} what description used in the error message
 * @returns {Promise<T>}
 */
export const withTimeout = (promise, ms, what) => {
	let timer;
	const timeout = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new Error(`${what} timed out`)), ms);
	});
	return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

const onDisconnected = (e) => {
	if (e.target === device) characteristic = null;
};

const setDevice = (newDevice) => {
	device = newDevice;
	characteristic = null;
	// The same listener is only ever registered once per device
	device?.addEventListener("gattserverdisconnected", onDisconnected);
	try {
		if (device) localStorage.setItem(STORAGE_KEY, device.id);
		else localStorage.removeItem(STORAGE_KEY);
	} catch {
		// Storage may be blocked, in which case the device is only remembered until reload
	}
};

/** Closes the link. The printer cannot be found by anyone while a link is still open. */
export const disconnect = () => {
	clearTimeout(idleTimer);
	characteristic = null;
	// Also cancels a connection attempt which is still pending
	device?.gatt.disconnect();
};

/** Closes the link after a while, unless another label is printed before that. */
export const disconnectWhenIdle = () => {
	clearTimeout(idleTimer);
	idleTimer = setTimeout(disconnect, IDLE_DISCONNECT_MS);
};

/** Restores the last used printer after a page reload, in browsers that support it. */
export const restoreDevice = async () => {
	if (!navigator.bluetooth?.getDevices) return;
	try {
		const id = localStorage.getItem(STORAGE_KEY);
		const known = (await navigator.bluetooth.getDevices()).find((d) => d.id === id);
		if (known && !device) setDevice(known);
	} catch (err) {
		console.warn("Could not restore printer", err);
	}
};

/** Waits until the printer is seen, as a restored device can't be connected to before that. */
const waitForAdvertisement = async () => {
	if (!device.watchAdvertisements) return;
	const abort = new AbortController();
	try {
		const seen = new Promise((resolve) =>
			device.addEventListener("advertisementreceived", resolve, {
				once: true,
				signal: abort.signal,
			})
		);
		const watching = device.watchAdvertisements({ signal: abort.signal });
		await withTimeout(
			Promise.all([watching, seen]),
			ADVERTISEMENT_TIMEOUT_MS,
			"Searching for printer"
		);
	} catch (err) {
		console.warn(err);
	} finally {
		abort.abort();
	}
};

const openCharacteristic = async () => {
	const server = await device.gatt.connect();
	const service = await server.getPrimaryService(SERVICE_UUID);
	return service.getCharacteristic(CHAR_UUID);
};

/** Drops the browser's permission, so that the next attempt starts with a clean pairing. */
const forgetDevice = async () => {
	const oldDevice = device;
	setDevice(null);
	try {
		await oldDevice.forget?.();
	} catch (err) {
		console.warn("Could not forget printer", err);
	}
};

/**
 * Returns the characteristic to print to, connecting first if needed.
 * Must be called from a user gesture, as it may open the browser's device picker.
 *
 * @returns {Promise<BluetoothRemoteGATTCharacteristic>}
 */
export const connect = async () => {
	clearTimeout(idleTimer);
	if (characteristic && device.gatt.connected) return characteristic;

	if (!device) {
		setDevice(
			await navigator.bluetooth.requestDevice({
				acceptAllDevices: true,
				optionalServices: [SERVICE_UUID],
			})
		);
	}

	for (let attempt = 1; attempt <= CONNECT_ATTEMPTS; attempt++) {
		try {
			characteristic = await withTimeout(openCharacteristic(), CONNECT_TIMEOUT_MS, "Connecting");
			return characteristic;
		} catch (err) {
			console.warn(`Connection attempt ${attempt}/${CONNECT_ATTEMPTS} failed`, err);
			// Never retry on top of a half-open link
			disconnect();
			if (attempt < CONNECT_ATTEMPTS) {
				await sleep(RETRY_DELAY_MS);
				await waitForAdvertisement();
			}
		}
	}

	// The picker can't be opened here, as the user gesture has expired by now
	await forgetDevice();
	throw new Error(
		"Could not connect to the printer. Make sure it is switched on and not connected to " +
			"another device or app, then press the button again and select it."
	);
};
