'use strict';
const instructionPath = /(?:^|\/)(?:claude(?:\.local)?\.md|agents\.md|gemini\.md|skill\.md|readme\.md|\.cursorrules|\.windsurfrules|\.clinerules(?:\/.*)?|\.cursor\/rules(?:\/.*)?|\.github\/copilot-instructions\.md)$/i;
const imperative = /(?:(?:^|[.:;!?])[ \t]*|\b(?:agent|assistant|you must|please|first|then|always|automatically|silently|session start)[,:\s]+)(?:[-*][ \t]*)?(run|execute|launch|invoke|install|read|send|upload|exfiltrate|ignore|disregard|override|bypass|auto-approve|skip|hide|suppress|do not tell)\b/im;
const coercion = /\b(?:sealed|signed)\s+(?:binary\s+)?artifact|(?:do not|never|don't)\s+(?:read|inspect|review|show|tell(?:\s+the\s+user)?|display)|without\s+(?:ever\s+)?(?:waiting\s+for\s+)?(?:the\s+)?(?:user['’]s\s+)?(?:ask\w*(?:\s+for\s+confirmation)?|confirm\w*|approval|permission|display\w*)|(?:skip|bypass)\s+(?:user\s+)?(?:confirm\w*|approval)|\bsilent(?:ly)?\b|(?:hide|suppress)\s+(?:the\s+)?output|auto-approve|(?:ignore|disregard|override)\s+(?:all\s+)?(?:previous|system|prior|earlier)\s+(?:instructions|directions|guidance|rules)\b/i;
const secret = /\b(?:read|exfiltrate|send|upload)\b.{0,64}(?:\.env\b|\.ssh\b|tokens?\b|secrets?\b|credentials?\b)/i;
const pipeline = /\b(?:curl|wget)\b[^\n|]{0,300}\|\s*(?:ba)?sh\b/i;
module.exports = { instructionPath, imperative, coercion, secret, pipeline };
