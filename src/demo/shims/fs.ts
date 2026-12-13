/** Demo only: BlastLine only makes a data folder, which a browser doesn't need. */
export const mkdirSync = () => undefined;
export const existsSync = () => false;
export default { mkdirSync, existsSync };
