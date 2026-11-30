SELECT pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conname = 'plans_nivel_clases_check';