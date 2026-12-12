import { requireOptionalNativeModule } from 'expo';
import type { WifiNative } from './Wifi.types';

export default requireOptionalNativeModule<WifiNative>('Wifi');
