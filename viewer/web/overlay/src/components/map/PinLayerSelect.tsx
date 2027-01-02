/**
 * Public viewer stand-in. The full app's version of this file lists the
 * owner's pin layers from the owner's server; pin placement is never switched
 * on in the viewer, so this one draws nothing and the original code (and the
 * AI client it imports) is not part of the public build.
 */

export const PinLayerSelect = (_props: Record<string, unknown>) => null;

export default PinLayerSelect;
