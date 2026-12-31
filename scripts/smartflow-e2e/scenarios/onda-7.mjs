// Onda 7 do SmartFlow documental (rascunho do setup; os cenarios entram a seguir).
import { prepare as prepareOnda6, setup as setupOnda6 } from "./onda-6.mjs";

export async function setup() {
  await setupOnda6();
}

export async function prepare(id) {
  await prepareOnda6(id);
}

export const scenarios = [];
