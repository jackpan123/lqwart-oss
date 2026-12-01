/** Uploaded GLB must be self-contained: no remote URLs or sidecar requests after reload. */
export function validateSceneGlb(bytes: Uint8Array): boolean {
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (
      bytes.length < 20 ||
      view.getUint32(0, true) !== 0x46546c67 ||
      view.getUint32(4, true) !== 2 ||
      view.getUint32(8, true) !== bytes.length
    )
      return false;
    const length = view.getUint32(12, true);
    if (view.getUint32(16, true) !== 0x4e4f534a || length > bytes.length - 20)
      return false;
    const json = JSON.parse(
      new TextDecoder().decode(bytes.subarray(20, 20 + length))
    );
    if (json.asset?.version !== '2.0') return false;
    const resources = [...(json.images ?? []), ...(json.buffers ?? [])];
    return resources.every(
      (resource) =>
        resource.uri === undefined ||
        /^data:(image\/(png|jpeg|webp)|application\/(octet-stream|gltf-buffer));base64,/.test(
          resource.uri
        )
    );
  } catch {
    return false;
  }
}
