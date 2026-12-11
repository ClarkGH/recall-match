import { Transform } from "node:stream";

// R2: errors the stream once more than `limit` bytes pass through.
export function byteCap(limit: number, what: string) {
    let seen = 0;
    const stream = new Transform({
        transform(chunk: Buffer, _encoding, done) {
            seen += chunk.length;
            if (seen > limit) done(new Error(`${what} is over the ${limit}-byte cap; aborting`));
            else done(null, chunk);
        },
    });
    return Object.assign(stream, { bytes: () => seen });
}
