import type {IAuthRepository} from '../../contracts/IAuthRepository';

export class SignIn {
  constructor(private authRepository: IAuthRepository) {}

  execute(email: string, password: string) {
    return this.authRepository.signIn(email, password);
  }
}
