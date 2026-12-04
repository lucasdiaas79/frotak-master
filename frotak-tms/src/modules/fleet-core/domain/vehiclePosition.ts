/**
 * Veiculo com posicao de verdade para o mapa. Sem rastreador, o cadastro chega com lat/lng
 * vazios, que o mapeamento transforma em 0: o ponto 0,0 fica no meio do Atlantico e nao e posicao.
 */
export function hasMapPosition(vehicle: { lat?: number | null; lng?: number | null }) {
  const { lat, lng } = vehicle;
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    !(lat === 0 && lng === 0)
  );
}
