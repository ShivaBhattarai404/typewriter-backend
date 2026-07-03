const ORDER = {
  viewer: 1,
  editor: 2,
  owner: 3,
}

export function canAtLeast(role, requiredRole) {
  return (ORDER[role] ?? 0) >= (ORDER[requiredRole] ?? 0)
}
