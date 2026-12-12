// 초월함수는 이 파일에만 둔다(lint). 나머지는 IEEE 배정밀도 사칙과 floor·round·min·max·abs·imul뿐이다.
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const pow = (x: number, y: number) => Math.pow(x, y);
export const cos = (x: number) => Math.cos(x);
