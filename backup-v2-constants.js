// Shared browser/Node constants for authenticated V2 backup bundles.
// Keep the HKDF domain separator and filename grammar defined exactly once.
(() => {
  const manifestHkdfInfo = "KVS-SAMADHAN-FINAL-BACKUP-MANIFEST-HMAC-V2\0";
  const collectionPrefix = "collection-";
  const collectionSuffix = ".json.enc";
  const slash = String.fromCharCode(92);
  const regexMetaCharacters = new Set([slash, ".", "*", "+", "?", "^", "$", "{", "}", "(", ")", "|", "[", "]"]);
  const escapeRegexLiteral = value => Array.from(value, character =>
    regexMetaCharacters.has(character) ? slash + character : character
  ).join("");
    regexMetaCharacters.has(character) ? "\\\\" + character : character
  ).join("");
  const encryptedCollectionFilename = new RegExp(
    "^" + escapeRegexLiteral(collectionPrefix) + "[a-f0-9]{20}" +
    escapeRegexLiteral(collectionSuffix) + "$"
  );
  Object.defineProperty(globalThis, "KVS_SAMADHAN_BACKUP_V2", {
    value: Object.freeze({
      manifestHkdfInfo,
      collectionPrefix,
      collectionSuffix,
      isEncryptedCollectionFilename: name => typeof name === "string" && encryptedCollectionFilename.test(name)
    }),
    configurable: false,
    enumerable: false,
    writable: false
  });
})();
