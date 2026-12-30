import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.hookline.towtruck3d',
  appName: 'Hookline',
  webDir: 'dist',
  backgroundColor: '#16222E',
  zoomEnabled: false,
  loggingBehavior: 'debug',
  ios: {
    contentInset: 'never',
    scrollEnabled: false,
    allowsLinkPreview: false,
    preferredContentMode: 'mobile',
    backgroundColor: '#16222E',
  },
  plugins: {
    SplashScreen: {
      launchAutoHide: true,
      backgroundColor: '#16222E',
    },
  },
};

export default config;
