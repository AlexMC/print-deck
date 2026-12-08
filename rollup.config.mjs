import commonjs from "@rollup/plugin-commonjs";
import json from "@rollup/plugin-json";
import nodeResolve from "@rollup/plugin-node-resolve";
import terser from "@rollup/plugin-terser";
import typescript from "@rollup/plugin-typescript";

const watching = Boolean(process.env.ROLLUP_WATCH);
const bin = "me.alexcarvalho.printdeck.sdPlugin/bin";

const plugins = () => [
  typescript(),
  json(),
  nodeResolve({ browser: false, exportConditions: ["node"], preferBuiltins: true }),
  commonjs(),
  !watching && terser()
];

export default [
  {
    input: "src/plugin.ts",
    output: { file: `${bin}/plugin.js`, sourcemap: watching, inlineDynamicImports: true },
    plugins: [
      ...plugins(),
      {
        name: "module-package",
        generateBundle() {
          this.emitFile({ fileName: "package.json", source: "{\"type\":\"module\"}", type: "asset" });
        }
      }
    ]
  },
  {
    input: "src/setup.ts",
    output: { file: `${bin}/setup.js`, inlineDynamicImports: true },
    plugins: plugins()
  }
];
