import { fileURLToPath } from "node:url";

// R1: a constant, never an input.
export const SOURCE_URL = "https://static.nhtsa.gov/odi/ffdd/rcl/FLAT_RCL_POST_2010.zip";
export const ZIP_ENTRY = "FLAT_RCL_POST_2010.txt";

const DATA_DIR = fileURLToPath(new URL("../../data/", import.meta.url));
export const ZIP_PATH = `${DATA_DIR}FLAT_RCL_POST_2010.zip`;
export const META_PATH = `${DATA_DIR}FLAT_RCL_POST_2010.meta.json`;

// R2
export const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;
export const MAX_EXTRACTED_BYTES = 1024 * 1024 * 1024;

export type DownloadMeta = { dataAsOf: string; downloadedAt: string; bytes: number };
