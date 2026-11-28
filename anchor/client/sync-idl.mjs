// Copies the IDL + TS types produced by `anchor idl build` into client/.
import { copyFileSync } from "node:fs";
copyFileSync("target/idl/pasaje.json", "client/pasaje.json");
copyFileSync("target/types/pasaje.ts", "client/pasaje.ts");
console.log("client/pasaje.{json,ts} updated");
