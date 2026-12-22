/**
 * Um único elemento de áudio para o app inteiro.
 * Tocar stream HTTP não exige CORS: o <audio> reproduz direto do CDN.
 */
export const audio: HTMLAudioElement = new Audio();

audio.preload = "auto";
audio.volume = 0.9;
