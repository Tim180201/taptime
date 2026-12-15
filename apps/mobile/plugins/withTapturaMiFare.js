const { copyFileSync } = require('node:fs');
const { join } = require('node:path');
const { withXcodeProject } = require('expo/config-plugins');

module.exports = config => withXcodeProject(config, mod => {
  const name = 'TapturaMiFare.m';
  const project = mod.modResults;
  copyFileSync(join(__dirname, name), join(mod.modRequest.platformProjectRoot, name));
  if (!project.hasFile(name)) {
    project.addSourceFile(name, { target: project.getFirstTarget().uuid }, project.getFirstProject().firstProject.mainGroup);
  }
  return mod;
});
