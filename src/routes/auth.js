import express from 'express'
import { asyncHandler } from '../utils/asyncHandler.js'
import { createUser, authenticateUser, issueAccessToken, findUserById } from '../services/users.js'
import { requireUser } from '../auth/currentUser.js'
import { parseBody, signupSchema, loginSchema } from '../utils/validation.js'

export const authRouter = express.Router()

authRouter.post('/signup', asyncHandler(async (req, res) => {
  const { email, password, fullName } = parseBody(signupSchema, req.body)
  const user = await createUser({ email, password, fullName })
  const accessToken = issueAccessToken(user)
  res.status(201).json({ user, accessToken })
}))

authRouter.post('/login', asyncHandler(async (req, res) => {
  const { email, password } = parseBody(loginSchema, req.body)
  const user = await authenticateUser({ email, password })
  if (!user) {
    return res.status(401).json({ error: 'Invalid credentials' })
  }
  const accessToken = issueAccessToken(user)
  res.json({ user, accessToken })
}))

authRouter.get('/me', requireUser, asyncHandler(async (req, res) => {
  const user = await findUserById(req.user.id)
  res.json({ user })
}))
