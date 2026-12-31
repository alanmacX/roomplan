/**
 * Control-layer facade over device-layer capability registry & contracts.
 * Strategy and Studio layers depend on this facade instead of skipping directly to device/.
 */
export { get_types, supports_actions, valid_cap_value } from '../device/registry.ts';
export {
  formatCapValue,
  getDeviceContract,
  listStudioDevices,
  readDeviceCapability,
  readDeviceCapabilitySafe,
  validateDeviceRead,
  validateDeviceWrite,
} from '../device/contract.ts';
