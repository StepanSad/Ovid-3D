'use strict';

/**
 * Які адреси програма дозволяє відкрити в системі (shell.openExternal): лише https і без логіну чи пароля в адресі.
 * Усе інше (file:, javascript:, ms-msdt:, tg:, http: тощо) відхиляється. Головний процес перевіряє адресу тут,
 * бо запит приходить з вікна. Модуль без залежностей від Electron, тож його перевіряють юніт-тести.
 */
function isSafeExternalUrl(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048) return false;
  let url;
  try {
    url = new URL(value);
  } catch (e) {
    return false;
  }
  return url.protocol === 'https:' && url.hostname !== '' && url.username === '' && url.password === '';
}

module.exports = { isSafeExternalUrl };
