/** Module boundary rules from docs/03-architecture.md §A.4. */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'domain-imports-only-kernel',
      comment: 'domain/ may import only its own domain and shared/kernel',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/[^/]*/?domain/' },
      to: {
        path: '^src/',
        pathNot: ['^src/modules/$1/[^/]*/?domain/', '^src/shared/kernel/'],
      },
    },
    {
      name: 'modules-use-public-index-only',
      comment: 'another module may be imported only through its index.ts',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/' },
      to: { path: '^src/modules/([^/]+)/', pathNot: ['^src/modules/$1/', '^src/modules/[^/]+/index\.ts$'] },
    },
    {
      name: 'app-uses-module-index-and-ui-only',
      severity: 'error',
      from: { path: '^src/app/' },
      to: { path: '^src/modules/', pathNot: '^src/modules/[^/]+/index\.ts$' },
    },
    {
      name: 'nothing-imports-other-infrastructure',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/' },
      to: { path: '^src/modules/([^/]+)/[^/]*/?infrastructure/', pathNot: '^src/modules/$1/' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '\.(test|int\.test)\.ts$' },
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default'],
    },
  },
};
