import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';
import {
  parseSync,
  type CallExpression,
  type ClassDeclaration,
  type ClassMethod,
  type Decorator,
  type Expression,
  type Module,
  type PrivateMethod,
  type PrivateName,
  type PropertyName,
} from '@swc/core';

const HTTP_METHOD_DECORATORS = new Set([
  'Get',
  'Post',
  'Put',
  'Patch',
  'Delete',
  'Head',
  'Options',
  'All',
]);

const ADMIN_PERMISSION_DECORATORS = new Set([
  'RequireAdminPermission',
  'NoAdminPermissionRequired',
]);

function controllerFiles(dir: string): string[] {
  const result: string[] = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      result.push(...controllerFiles(fullPath));
      continue;
    }
    if (entry.endsWith('.controller.ts') && !entry.endsWith('.spec.ts')) {
      result.push(fullPath);
    }
  }
  return result;
}

function decoratorCall(decorator: Decorator): CallExpression | null {
  return decorator.expression.type === 'CallExpression'
    ? decorator.expression
    : null;
}

function expressionName(expression: Expression): string | null {
  if (expression.type === 'Identifier') return expression.value;
  if (expression.type === 'ParenthesisExpression') {
    return expressionName(expression.expression);
  }
  if (
    expression.type === 'MemberExpression' &&
    expression.property.type === 'Identifier'
  ) {
    return expression.property.value;
  }
  return null;
}

function callName(call: CallExpression): string | null {
  const { callee } = call;
  if (callee.type === 'Identifier') return callee.value;
  if (
    callee.type === 'MemberExpression' &&
    callee.property.type === 'Identifier'
  ) {
    return callee.property.value;
  }
  return null;
}

function hasDecorator(
  decorators: Decorator[] | undefined,
  names: Set<string>,
): boolean {
  return (decorators ?? []).some((decorator) => {
    const call = decoratorCall(decorator);
    return call ? names.has(callName(call) ?? '') : false;
  });
}

function usesAdminPermissionGuard(decorators: Decorator[] | undefined): boolean {
  return (decorators ?? []).some((decorator) => {
    const call = decoratorCall(decorator);
    if (!call) return false;
    return (
      callName(call) === 'UseGuards' &&
      call.arguments.some(
        (argument) => expressionName(argument.expression) === 'AdminPermissionGuard',
      )
    );
  });
}

function memberName(key: PropertyName | PrivateName): string {
  if (key.type === 'PrivateName') return `#${key.id.value}`;
  if (key.type === 'Identifier' || key.type === 'StringLiteral') return key.value;
  if (key.type === 'NumericLiteral') return String(key.value);
  return '<computed>';
}

function classDeclarations(module: Module): ClassDeclaration[] {
  const result: ClassDeclaration[] = [];
  for (const item of module.body) {
    if (item.type === 'ClassDeclaration') {
      result.push(item);
    } else if (
      item.type === 'ExportDeclaration' &&
      item.declaration.type === 'ClassDeclaration'
    ) {
      result.push(item.declaration);
    }
  }
  return result;
}

function methodsOf(
  classDeclaration: ClassDeclaration,
): Array<ClassMethod | PrivateMethod> {
  return classDeclaration.body.filter(
    (member): member is ClassMethod | PrivateMethod =>
      member.type === 'ClassMethod' || member.type === 'PrivateMethod',
  );
}

describe('admin permission metadata coverage', () => {
  it('requires every AdminPermissionGuard route to declare admin permission metadata', () => {
    const sourceRoot = join(__dirname, '../..');
    const missing: string[] = [];

    for (const file of controllerFiles(sourceRoot)) {
      const module = parseSync(readFileSync(file, 'utf8'), {
        syntax: 'typescript',
        tsx: false,
        decorators: true,
      });

      for (const classDeclaration of classDeclarations(module)) {
        if (!usesAdminPermissionGuard(classDeclaration.decorators)) continue;
        const classHasPermissionMetadata = hasDecorator(
          classDeclaration.decorators,
          ADMIN_PERMISSION_DECORATORS,
        );

        for (const member of methodsOf(classDeclaration)) {
          const methodDecorators = member.function.decorators;
          if (!hasDecorator(methodDecorators, HTTP_METHOD_DECORATORS)) continue;
          if (
            classHasPermissionMetadata ||
            hasDecorator(methodDecorators, ADMIN_PERMISSION_DECORATORS)
          ) {
            continue;
          }
          missing.push(
            `${relative(sourceRoot, file)}:${classDeclaration.identifier.value}.${memberName(member.key)}`,
          );
        }
      }
    }

    expect(missing).toEqual([]);
  });
});
