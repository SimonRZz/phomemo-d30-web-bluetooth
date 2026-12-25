import { withTimeout } from "./connection.js";

const WRITE_TIMEOUT_MS = 10000;

// Seems to work best with 128 bytes
const PACKET_SIZE_BYTES = 128;

/**
 * Return the header data needed to start the print session.
 * Adapted from {@link https://github.com/Knightro63/phomemo}
 *
 * @param {number} mmWidth the width (in mm) of the image. labels are printed vertically, so for e.g. a 40mm W x 12mm H label this would be 12.
 * @param {number} bytes the amount of bytes expected per row of the image e.g. (data.length / mmWidth)
 * @returns {Uint8Array}
 */
const HEADER_DATA = (mmWidth, bytes) =>
	new Uint8Array([
		0x1b,
		0x40,
		0x1d,
		0x76,
		0x30,
		0x00,
		mmWidth % 256,
		Math.floor(mmWidth / 256),
		bytes % 256,
		Math.floor(bytes / 256),
	]);

/** Constant data which ends the print session. */
const END_DATA = new Uint8Array([0x1b, 0x64, 0x00]);

/**
 * Determines a given pixel to be either black (1, print) or white (0, don't print).
 * Everything that isn't near-white is printed, so that colored pixels (e.g. emojis) show up.
 *
 * @param {HTMLCanvasElement} canvas the canvas you're printing
 * @param {Uint8Array} imageData the image data to check
 * @param {number} x X of the pixel to check
 * @param {number} y Y of the pixel to check
 * @returns {number} 1 if pixel should be printed black, 0 if white
 */
const getWhitePixel = (canvas, imageData, x, y) => {
	const idx = (canvas.width * y + x) * 4;
	const red = imageData[idx];
	const green = imageData[idx + 1];
	const blue = imageData[idx + 2];
	const alpha = imageData[idx + 3];
	// Treat fully transparent pixels as white (background).
	// Otherwise, treat any pixel that isn't near-white as black to print.
	// Checking all channels > 240 (rather than luminance) correctly handles
	// saturated colors like yellow ⚡ that have high luminance but should print.
	if (alpha < 128) return 0;
	return red > 240 && green > 240 && blue > 240 ? 0 : 1;
};

/**
 * Given a canvas, converts it to a byte array in the format expected by the Phomemo D30.
 * Adapted from {@link https://github.com/WebBluetoothCG/demos/tree/gh-pages/bluetooth-printer}
 *
 * @param {HTMLCanvasElement} canvas the canvas to convert to print data
 * @returns {Uint8Array} the byte array to transmit (in chunks) to the Bluetooth printer
 */
const getPrintData = (canvas) => {
	const ctx = canvas.getContext("2d");
	const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height).data;

	// Each 8 pixels in a row is represented by a byte
	const data = new Uint8Array((canvas.width / 8) * canvas.height);
	let offset = 0;
	// Loop through image rows in bytes
	for (let i = 0; i < canvas.height; ++i) {
		for (let k = 0; k < canvas.width / 8; ++k) {
			const k8 = k * 8;
			// Pixel to bit position mapping
			data[offset++] =
				getWhitePixel(canvas, imageData, k8 + 0, i) * 128 +
				getWhitePixel(canvas, imageData, k8 + 1, i) * 64 +
				getWhitePixel(canvas, imageData, k8 + 2, i) * 32 +
				getWhitePixel(canvas, imageData, k8 + 3, i) * 16 +
				getWhitePixel(canvas, imageData, k8 + 4, i) * 8 +
				getWhitePixel(canvas, imageData, k8 + 5, i) * 4 +
				getWhitePixel(canvas, imageData, k8 + 6, i) * 2 +
				getWhitePixel(canvas, imageData, k8 + 7, i);
		}
	}

	return data;
};

/**
 * Given a Bluetooth characteristic and a canvas, sends the necessary data to print it.
 * @param {BluetoothRemoteGATTCharacteristic} characteristic
 * @param {HTMLCanvasElement} canvas
 */
export const printCanvas = async (characteristic, canvas) => {
	const data = getPrintData(canvas);
	const write = (bytes) =>
		withTimeout(characteristic.writeValueWithResponse(bytes), WRITE_TIMEOUT_MS, "Printing");

	await write(HEADER_DATA(canvas.width / 8, data.length / (canvas.width / 8)));

	for (let i = 0; i < data.length; i += PACKET_SIZE_BYTES) {
		await write(data.slice(i, i + PACKET_SIZE_BYTES));
		console.log(`Sent ${Math.min(i + PACKET_SIZE_BYTES, data.length)}/${data.length} bytes`);
	}

	console.log(`Sent ${data.length}/${data.length} bytes (done)`);
	await write(END_DATA);
};
