/** A new key of an order: a random UUID. `crypto.randomUUID` exists only on a page over HTTPS or on localhost; this works on every page. */
export function orderKey(){
 const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=bytes[6]&15|64;bytes[8]=bytes[8]&63|128;
 return Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})/,'$1-$2-$3-$4-');
}
