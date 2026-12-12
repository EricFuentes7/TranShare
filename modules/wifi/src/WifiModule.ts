import { NativeModule, requireNativeModule } from 'expo';

declare class WifiModule extends NativeModule<{}> {
  hello(): string;
}

export default requireNativeModule<WifiModule>('Wifi');
