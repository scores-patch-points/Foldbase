// what Foldbase takes of fast-formula-parser: the parser and its error type, and formulajs for the functions the parser lacks
const FormulaParser = require('fast-formula-parser');
const FormulaError = require('fast-formula-parser/formulas/error');
const { Infix } = require('fast-formula-parser/formulas/operators');
const F = require('@formulajs/formulajs');
module.exports = { FormulaParser, FormulaError, Infix, more: F };
