import { registerWebModule, NativeModule } from 'expo';

// WifiModule is not available on the web platform.
class WifiModule extends NativeModule<{}> {}

export default registerWebModule(WifiModule, 'WifiModule');
