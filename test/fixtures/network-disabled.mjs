globalThis.fetch = async (input) => {
  throw new Error(`network-disabled: fetch ${String(input)}`);
};
