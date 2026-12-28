const message = '[migration] Migration commands are disabled in the approved project workflow. Use the separately reviewed, staging-only procedure after all safety prerequisites are verified.';
console.error(message);
process.exitCode = 78;
