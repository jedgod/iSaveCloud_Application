import type {IAuthRepository} from '../../contracts/IAuthRepository';

export class SignUp {
  constructor(private authRepository: IAuthRepository) {}

  execute(name: string, email: string, password: string) {
    return this.authRepository.signUp(name, email, password);
  }
}
