// @ts-check
import { FRENCH } from "./french.js";

/** @typedef {Record<string, string | number>} Values */

/** English texts are the keys: a missing translation shows the English text. @type {Record<string, string>} */
let dictionary = {};

/** @param {string | undefined} language "en" or "fr"; without it, the first one the browser asks for */
export function chooseLanguage(language) {
  const wanted = (language || navigator.language).toLowerCase();
  const french = wanted.startsWith("fr");
  dictionary = french ? FRENCH : {};
  document.documentElement.lang = french ? "fr" : "en";
}

/** Translates a text and fills its {placeholders}. @param {string} text @param {Values} [values] @returns {string} */
export function t(text, values = {}) {
  return (dictionary[text] ?? text).replace(/\{(\w+)\}/g, (whole, name) => {
    const value = values[name];
    // The only value that is a word of the program rather than something typed by a person.
    return value === undefined ? whole : name === "what" ? t(String(value)) : String(value);
  });
}

/** In French, zero is singular. @param {number} n @param {string} one @param {string} many texts with {n} */
export function count(n, one, many) {
  const single = document.documentElement.lang === "fr" ? n < 2 : n === 1;
  return t(single ? one : many, { n });
}

/** "a, b and c" @param {string[]} items */
export function enumerate(items) {
  return new Intl.ListFormat(document.documentElement.lang).format(items);
}
