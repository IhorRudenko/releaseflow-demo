import packageInfo from '../package.json' with { type: 'json' };

export const release = {
  app: packageInfo.name,
  version: `v${packageInfo.version}`,
  description: 'Neue Version verfügbar',
};
