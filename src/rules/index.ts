import type { Rule } from '../types.ts';
import { alwaysLoadedBudget, duplicateContent, fileTokenBudget } from './budget.ts';
import { conflictingDirectives } from './consistency.ts';
import { dangerousInstruction, secret } from './safety.ts';
import { brokenImport, brokenLink, brokenPathReference, packageManagerMismatch, unknownScript } from './stale.ts';
import { emptyFile, frontmatterSyntax, invalidFieldValue, requiredFields, skillName, unknownFrontmatterField, unknownTool } from './structure.ts';
import { emphasisOveruse, vagueInstruction } from './style.ts';
import { cursorRuleActivation, descriptionTrigger, overlappingDescriptions, skillDescription } from './triggering.ts';

export const rules: Rule[] = [
  frontmatterSyntax,
  unknownFrontmatterField,
  requiredFields,
  unknownTool,
  invalidFieldValue,
  skillName,
  emptyFile,
  skillDescription,
  descriptionTrigger,
  overlappingDescriptions,
  cursorRuleActivation,
  fileTokenBudget,
  alwaysLoadedBudget,
  duplicateContent,
  brokenLink,
  brokenPathReference,
  brokenImport,
  unknownScript,
  packageManagerMismatch,
  conflictingDirectives,
  emphasisOveruse,
  vagueInstruction,
  secret,
  dangerousInstruction,
];

export const ruleById = new Map(rules.map((r) => [r.meta.id, r]));
