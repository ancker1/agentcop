import type { Rule } from '../types.ts';
import { alwaysLoadedBudget, duplicateContent, fileTokenBudget } from './budget.ts';
import { conflictingDirectives } from './consistency.ts';
import { scopeMatchesNothing } from './scope.ts';
import { dangerousInstruction, secret } from './safety.ts';
import { packageManagerMismatch, unknownScript } from './commands.ts';
import { brokenImport, brokenLink } from './links.ts';
import { brokenPathReference } from './paths.ts';
import { emptyFile, legacyCursorrules, unknownDisableRule, frontmatterSyntax, invalidFieldValue, requiredFields, skillName, unknownFrontmatterField, unknownTool } from './structure.ts';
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
  legacyCursorrules,
  unknownDisableRule,
  skillDescription,
  descriptionTrigger,
  overlappingDescriptions,
  cursorRuleActivation,
  scopeMatchesNothing,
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
